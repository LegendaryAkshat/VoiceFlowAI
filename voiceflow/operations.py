"""Shared transactional operations for HTTP and the in-browser SQLite demo."""

from hashlib import sha256
from secrets import token_urlsafe

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .actions import seed_orders
from .db import Article, Case, Event, Message, Order, Store, Thread, audit
from .routing import redact


class DeskError(ValueError):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


def digest(secret: str):
    return sha256(secret.encode()).hexdigest()


def snapshot(db: Session, thread_id: str):
    thread = db.get(Thread, thread_id)
    if not thread:
        raise DeskError(404, "Conversation not found")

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


def catalog(store: Store):
    with store.session() as db:
        return [
            dict(row)
            for row in db.execute(
                select(Article.slug, Article.title, Article.body).order_by(Article.slug)
            ).mappings()
        ]


def start(store: Store):
    secret = token_urlsafe(32)
    with store.session.begin() as db:
        thread = Thread(secret_hash=digest(secret))
        db.add(thread)
        db.flush()
        seed_orders(db, thread)
        audit(db, thread, "customer", "session.started")
        return {"id": thread.id, "secret": secret}


def desk(store: Store):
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


def decide(store: Store, thread_id: str, case_id: str, verb: str, note: str):
    with store.session() as check:
        if not check.get(Thread, thread_id):
            raise DeskError(404, "Conversation not found")
    with store.write(thread_id) as (db, thread):
        case = db.get(Case, case_id)
        if not case or case.thread_id != thread.id:
            raise DeskError(404, "Request not found")
        note = redact(" ".join(note.split()))
        if verb in ("reject", "reply") and not note:
            raise DeskError(422, "Please provide a message")
        if case.kind == "warranty" and case.status == "pending" and verb in ("approve", "reject"):
            case.status = "approved" if verb == "approve" else "rejected"
            message = f"Warranty claim {case.id} was {case.status}."
        elif case.kind == "handoff" and case.status == "waiting" and verb == "accept":
            thread.status, case.status = "human", "assigned"
            message = "A specialist has joined the conversation."
        elif case.kind == "handoff" and case.status == "assigned" and verb in ("reply", "resolve"):
            message = ""
            if verb == "resolve":
                case.status, thread.status = "resolved", "active"
                message = "This handoff is resolved. Nova is available again."
        else:
            raise DeskError(409, "That action is unavailable for this request")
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
