"""JSON boundary for the browser worker. No network or server credentials."""

import json
from secrets import compare_digest

from . import operations
from .agent import Support
from .db import Base, Store, Thread


def encode(row):
    if isinstance(row, Base):
        return {column.key: getattr(row, column.key) for column in row.__table__.columns}
    raise TypeError(type(row).__name__)


class BrowserDesk:
    def __init__(self, path: str):
        self.store = Store(f"sqlite:///{path}")
        self.store.initialize()
        self.support = Support(self.store, None)

    async def request(self, payload: str) -> str:
        try:
            result = await self.dispatch(**json.loads(payload))
        except (ValueError, LookupError) as err:
            return json.dumps({"error": str(err)})
        return json.dumps({"result": result}, default=encode)

    async def dispatch(self, path: str, secret: str = "", body: dict | None = None):
        if path == "health":
            return {
                "status": "ok",
                "voice": "browser",
                "storage": "sqlite",
                "classifier": "local",
                "demo_access": True,
                "runtime": "browser",
            }
        if path == "catalog":
            return operations.catalog(self.store)
        if path == "threads" and body is not None:
            return operations.start(self.store)

        group, *parts = path.split("/")
        if group == "desk":
            if secret != "demo-operator":
                raise ValueError("Operator access required")
            if not parts:
                return operations.desk(self.store)
            thread_id = parts[0]
            if len(parts) == 2 and body:
                operations.decide(
                    self.store, thread_id, parts[1], body["action"], body.get("note", "")[:500]
                )
        elif group == "threads" and parts:
            thread_id = parts[0]
            with self.store.session() as db:
                row = db.get(Thread, thread_id)
                if not row or not compare_digest(row.secret_hash, operations.digest(secret)):
                    raise ValueError("This session is no longer available. Start a new session.")
            if parts[1:] == ["messages"] and body:
                await self.support.aturn(
                    thread_id, body["text"], body["request_id"], body.get("channel", "chat")
                )
        else:
            raise ValueError("Unsupported operation")
        with self.store.session() as db:
            return operations.snapshot(db, thread_id)
