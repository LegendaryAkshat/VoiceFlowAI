"""FastAPI surface for the customer workspace and the human support desk."""

from contextlib import asynccontextmanager
from secrets import compare_digest
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import text

from . import operations
from .agent import Support
from .config import Settings
from .db import Store, Thread


class Input(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    text: str = Field(min_length=1, max_length=1000)
    request_id: str = Field(min_length=8, max_length=80, pattern="^[a-zA-Z0-9_-]+$")
    channel: Literal["chat", "voice"] = "chat"


class Decision(BaseModel):
    action: Literal["accept", "reply", "resolve", "approve", "reject"]
    note: str = Field(default="", max_length=500)


def create_app(settings: Settings | None = None):
    config = settings or Settings()
    config.check()
    store = Store(config.database_url)
    support = Support(store, config)
    demo_access = config.demo_mode and not config.operator_token

    @asynccontextmanager
    async def lifespan(app):
        store.initialize()
        yield
        if support.tracer:
            support.tracer.flush()
        store.engine.dispose()

    app = FastAPI(title="VoiceFlow AI", version="1.0.0", lifespan=lifespan)

    @app.exception_handler(operations.DeskError)
    async def desk_error(request: Request, exc: operations.DeskError):
        return JSONResponse({"detail": str(exc)}, status_code=exc.status)

    @app.middleware("http")
    async def private(request: Request, call_next):
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response

    def customer(thread_id: str, authorization: Annotated[str, Header()] = ""):
        with store.session() as db:
            row = db.get(Thread, thread_id)
            if (
                not row
                or not authorization.startswith("Bearer ")
                or not compare_digest(row.secret_hash, operations.digest(authorization[7:]))
            ):
                raise HTTPException(401, "Invalid session")

    def operator(authorization: Annotated[str, Header()] = ""):
        expected = "demo-operator" if demo_access else config.operator_token
        if not compare_digest(authorization.encode(), f"Bearer {expected}".encode()):
            raise HTTPException(401, "Operator access required")

    @app.get("/api/health")
    def health():
        with store.session() as db:
            db.execute(text("SELECT 1"))
        return {
            "status": "ok",
            "voice": "livekit" if config.live_voice else "browser",
            "demo_access": demo_access,
            "storage": "postgresql" if store.postgres else "sqlite",
            "classifier": "langchain" if config.openai_api_key else "local",
        }

    @app.get("/api/catalog")
    def catalog():
        return operations.catalog(store)

    @app.post("/api/threads", status_code=201)
    def start():
        return operations.start(store)

    @app.get("/api/threads/{thread_id}", dependencies=[Depends(customer)])
    def get_thread(thread_id: str):
        with store.session() as db:
            return operations.snapshot(db, thread_id)

    @app.post("/api/threads/{thread_id}/messages", dependencies=[Depends(customer)])
    def send(thread_id: str, body: Input):
        try:
            support.turn(thread_id, body.text, body.request_id, body.channel)
        except ValueError as err:
            raise HTTPException(409, "Invalid turn or request ID already used") from err
        return get_thread(thread_id)

    @app.post("/api/threads/{thread_id}/voice", dependencies=[Depends(customer)])
    def voice_session(thread_id: str):
        from .voice import ticket

        if not config.live_voice:
            raise HTTPException(503, "Voice providers are not configured")
        return ticket(config, thread_id)

    @app.get("/api/desk", dependencies=[Depends(operator)])
    def desk():
        return operations.desk(store)

    @app.get("/api/desk/{thread_id}", dependencies=[Depends(operator)])
    def inspect(thread_id: str):
        return get_thread(thread_id)

    @app.post("/api/desk/{thread_id}/{case_id}", dependencies=[Depends(operator)])
    def decide(thread_id: str, case_id: str, body: Decision):
        operations.decide(store, thread_id, case_id, body.action, body.note)
        return get_thread(thread_id)

    return app


app = create_app()
