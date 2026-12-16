import os
from uuid import uuid4

import pytest
from sqlalchemy.exc import IntegrityError

from voiceflow.db import Case, Store, Thread
from voiceflow.knowledge import retrieve


@pytest.fixture
def store(tmp_path):
    store = Store(os.getenv("TEST_DATABASE_URL", f"sqlite:///{tmp_path}/test.db"))
    store.initialize()
    yield store
    store.engine.dispose()


def test_retrieval(store):
    store.initialize()
    with store.session() as db:
        assert retrieve(db, "How much are your headphones?")[0].slug == "arc"
        assert retrieve(db, "How do I pair Dot Air?")[0].slug == "pairing"
        assert retrieve(db, "And what colors?", "arc")[0].slug == "arc"
        assert retrieve(db, "What is the capital of Italy?") == []


def test_rollback_and_conflict(store):
    with store.session.begin() as db:
        thread = Thread(secret_hash="test")
        db.add(thread)
    slot = uuid4().hex
    with pytest.raises(IntegrityError), store.write(thread.id) as (db, row):
        row.status = "closed"
        for _ in range(2):
            db.add(
                Case(
                    id=uuid4().hex,
                    thread_id=row.id,
                    slot=slot,
                    kind="booking",
                    subject="service",
                    status="booked",
                )
            )
    with store.session() as db:
        assert db.get(Thread, thread.id).status == "active"
