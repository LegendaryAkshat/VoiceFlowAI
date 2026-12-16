"""FastAPI surface for the customer workspace and the human support desk."""

from contextlib import asynccontextmanager
from hashlib import sha256
from secrets import compare_digest, token_urlsafe
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from .actions import seed_orders
from .agent import Support
from .config import Settings
from .db import Article, Case, Event, Message, Order, Store, Thread, audit
from .routing import redact


class Input(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    text: str = Field(min_length=1, max_length=1000)
    request_id: str = Field(min_length=8, max_length=80, pattern="^[a-zA-Z0-9_-]+$")
    channel: Literal["chat", "voice"] = "chat"


class Decision(BaseModel):
    action: Literal["accept", "reply", "resolve", "approve", "reject"]
    note: str = Field(default="", max_length=500)


def digest(secret: str):
    return sha256(secret.encode()).hexdigest()


def snapshot(db: Session, thread_id: str):
    thread = db.get(Thread, thread_id)
    if not thread:
        raise HTTPException(404, "Conversation not found")

    def rows(model):
        return select(model).where(model.thread_id == thread_id)

    return {
        "id": thread.id,
        "status": thread.status,
        "created": thread.created,
        "orders": db.scalars(rows(Order).order_by(Order.number.desc())).all(),
        "cases": db.scalars(rows(Case).order_by(Case.created.desc())).all(),
        "messages": list(
            reversed(db.scalars(rows(Message).order_by(Message.id.desc()).limit(200)).all())
        ),
        "events": db.scalars(rows(Event).order_by(Event.id.desc()).limit(100)).all(),
    }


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
                or not compare_digest(row.secret_hash, digest(authorization[7:]))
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
        with store.session() as db:
            return [
                dict(row)
                for row in db.execute(
                    select(Article.slug, Article.title, Article.body).order_by(Article.slug)
                ).mappings()
            ]

    @app.post("/api/threads", status_code=201)
    def start():
        secret = token_urlsafe(32)
        with store.session.begin() as db:
            thread = Thread(secret_hash=digest(secret))
            db.add(thread)
            db.flush()
            seed_orders(db, thread)
            audit(db, thread, "customer", "session.started")
            return {"id": thread.id, "secret": secret}

    @app.get("/api/threads/{thread_id}", dependencies=[Depends(customer)])
    def get_thread(thread_id: str):
        with store.session() as db:
            return snapshot(db, thread_id)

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
        with store.session() as db:
            cases = db.scalars(
                select(Case)
                .where(Case.kind.in_(["warranty", "handoff"]))
                .order_by(
                    Case.status.in_(["pending", "waiting", "assigned"]).desc(), Case.created.desc()
                )
                .limit(200)
            ).all()
            stats = {
                name: db.scalar(select(func.count()).select_from(model))
                for name, model in [
                    ("conversations", Thread),
                    ("messages", Message),
                    ("requests", Case),
                ]
            }
            return {"cases": cases, "stats": stats}

    @app.get("/api/desk/{thread_id}", dependencies=[Depends(operator)])
    def inspect(thread_id: str):
        return get_thread(thread_id)

    @app.post("/api/desk/{thread_id}/{case_id}", dependencies=[Depends(operator)])
    def decide(thread_id: str, case_id: str, body: Decision):
        with store.session() as check:
            if not check.get(Thread, thread_id):
                raise HTTPException(404, "Conversation not found")
        with store.write(thread_id) as (db, thread):
            case = db.get(Case, case_id)
            if not case or case.thread_id != thread.id:
                raise HTTPException(404, "Request not found")
            verb = body.action
            note = redact(" ".join(body.note.split()))
            if verb in ("reject", "reply") and not note:
                raise HTTPException(422, "Please provide a message")
            if (
                case.kind == "warranty"
                and case.status == "pending"
                and verb in ("approve", "reject")
            ):
                case.status = "approved" if verb == "approve" else "rejected"
                message = f"Warranty claim {case.id} was {case.status}."
            elif case.kind == "handoff" and case.status == "waiting" and verb == "accept":
                thread.status, case.status = "human", "assigned"
                message = "A specialist has joined the conversation."
            elif (
                case.kind == "handoff"
                and case.status == "assigned"
                and verb in ("reply", "resolve")
            ):
                message = ""
                if verb == "resolve":
                    case.status, thread.status = "resolved", "active"
                    message = "This handoff is resolved. Nova is available again."
            else:
                raise HTTPException(409, "That action is unavailable for this request")
            case.note = note
            db.add(
                Message(
                    thread_id=thread.id,
                    role="operator",
                    text=f"{message} {note}".strip(),
                    channel="chat",
                )
            )
            audit(db, thread, "operator", f"case.{verb}", case_id=case.id, status=case.status)
        return get_thread(thread_id)

    return app


app = create_app()
