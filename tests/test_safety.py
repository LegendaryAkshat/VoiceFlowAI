from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

from sqlalchemy import select

from voiceflow.agent import Support
from voiceflow.config import Settings
from voiceflow.db import Case, Thread
from voiceflow.routing import route


def test_exact_confirmation_required():
    assert route("confirm booking", {"step": "confirm_claim"}) == "abort"
    assert route("yes", {}) != "confirm_booking"
    assert route("Confirm claim!", {"step": "confirm_claim"}) == "confirm_claim"


def test_competing_reservations_are_atomic(store):
    agent = Support(store, Settings(_env_file=None))
    with store.session.begin() as db:
        people = [Thread(secret_hash=uuid4().hex) for _ in range(2)]
        db.add_all(people)
    for p in people:
        agent.turn(p.id, "book a visit", uuid4().hex)
        agent.turn(p.id, "option two", uuid4().hex)
    with ThreadPoolExecutor(max_workers=2) as pool:
        answers = list(pool.map(lambda p: agent.turn(p.id, "confirm", uuid4().hex), people))
    assert sum("confirmed" in answer for answer in answers) == 1
    with store.session() as db:
        reservations = db.scalars(
            select(Case).where(Case.thread_id.in_([p.id for p in people]))
        ).all()
        assert len(reservations) == 1
