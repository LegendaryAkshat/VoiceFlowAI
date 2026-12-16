"""Shared schema. A synthetic customer owns exactly one isolated support thread."""

import sys
from contextlib import contextmanager
from datetime import UTC, datetime
from secrets import token_hex

from sqlalchemy import JSON, ForeignKey, UniqueConstraint, create_engine, event, text
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, sessionmaker


def embedding_type():
    if sys.platform == "emscripten":
        return JSON
    from pgvector.sqlalchemy import Vector

    return Vector(384).with_variant(JSON, "sqlite")


def key() -> str:
    return token_hex(12)


def now() -> str:
    return datetime.now(UTC).isoformat(timespec="milliseconds")


class Base(DeclarativeBase):
    pass


class Thread(Base):
    __tablename__ = "threads"
    id: Mapped[str] = mapped_column(primary_key=True, default=key)
    secret_hash: Mapped[str]
    created: Mapped[str] = mapped_column(default=now)
    updated: Mapped[str] = mapped_column(default=now, index=True)
    state: Mapped[dict] = mapped_column(JSON, default=dict)
    status: Mapped[str] = mapped_column(default="active")


class Order(Base):
    __tablename__ = "orders"
    thread_id: Mapped[str] = mapped_column(ForeignKey("threads.id"), primary_key=True)
    number: Mapped[str] = mapped_column(primary_key=True)
    product: Mapped[str]
    status: Mapped[str]
    detail: Mapped[str]
    warranty_until: Mapped[str | None]


class Article(Base):
    __tablename__ = "articles"
    slug: Mapped[str] = mapped_column(primary_key=True)
    title: Mapped[str]
    body: Mapped[str]
    keywords: Mapped[str]
    embedding: Mapped[list[float]] = mapped_column(embedding_type())


class Case(Base):
    __tablename__ = "cases"
    id: Mapped[str] = mapped_column(primary_key=True)
    thread_id: Mapped[str] = mapped_column(ForeignKey("threads.id"), index=True)
    kind: Mapped[str]
    subject: Mapped[str]
    status: Mapped[str]
    created: Mapped[str] = mapped_column(default=now)
    # Only a live reservation consumes a slot. NULL is distinct on both databases.
    slot: Mapped[str | None] = mapped_column(unique=True)
    order_number: Mapped[str | None]
    note: Mapped[str] = mapped_column(default="")


class Message(Base):
    __tablename__ = "messages"
    __table_args__ = (UniqueConstraint("thread_id", "request_id", "role"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    thread_id: Mapped[str] = mapped_column(ForeignKey("threads.id"), index=True)
    role: Mapped[str]
    text: Mapped[str]
    channel: Mapped[str]
    created: Mapped[str] = mapped_column(default=now)
    request_id: Mapped[str | None]
    details: Mapped[dict] = mapped_column(JSON, default=dict)


class Event(Base):
    __tablename__ = "events"
    id: Mapped[int] = mapped_column(primary_key=True)
    thread_id: Mapped[str] = mapped_column(ForeignKey("threads.id"), index=True)
    created: Mapped[str] = mapped_column(default=now)
    actor: Mapped[str]
    action: Mapped[str]
    data: Mapped[dict] = mapped_column(JSON, default=dict)


class Store:
    def __init__(self, url: str):
        self.engine = create_engine(url, pool_pre_ping=True)
        self.postgres = self.engine.dialect.name == "postgresql"
        if not self.postgres:

            @event.listens_for(self.engine, "connect")
            def configure(conn, _record):
                conn.execute("PRAGMA foreign_keys=ON")
                conn.execute("PRAGMA busy_timeout=15000")

        self.session = sessionmaker(self.engine, expire_on_commit=False)

    def initialize(self):
        from .knowledge import index_catalog

        with self.engine.begin() as conn:
            if self.postgres:
                conn.execute(text("SELECT pg_advisory_xact_lock(752113)"))
                conn.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))
            Base.metadata.create_all(conn)
            with Session(conn) as db:
                index_catalog(db)
                db.commit()

    @contextmanager
    def write(self, thread_id: str):
        # Serialize a turn and its side effects, including across API and voice workers.
        with self.session.begin() as db:
            if not self.postgres:
                db.execute(text("BEGIN IMMEDIATE"))
            thread = db.get(Thread, thread_id, with_for_update=True)
            if not thread:
                raise LookupError("Unknown conversation")
            yield db, thread
            thread.updated = now()


def audit(db: Session, thread: Thread, actor: str, action: str, **data):
    db.add(Event(thread_id=thread.id, actor=actor, action=action, data=data))
