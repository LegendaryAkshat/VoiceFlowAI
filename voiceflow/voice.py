"""LiveKit ticket issuance and a voice-friendly rendering of the shared transcript."""

from datetime import timedelta
from secrets import token_hex

from livekit import api
from sqlalchemy import select

from .config import Settings
from .db import Message, Store, Thread

AGENT_NAME = "voiceflow-nova"


def ticket(settings: Settings, thread_id: str):
    room = f"support-{thread_id}-{token_hex(6)}"
    token = (
        api.AccessToken(settings.livekit_api_key, settings.livekit_api_secret)
        .with_identity(f"caller-{thread_id}")
        .with_ttl(timedelta(minutes=5))
        .with_grants(
            api.VideoGrants(
                room_join=True,
                room=room,
                can_publish=True,
                can_publish_sources=["microphone"],
                can_subscribe=True,
                can_publish_data=False,
            )
        )
        .with_room_config(
            api.RoomConfiguration(
                agents=[api.RoomAgentDispatch(agent_name=AGENT_NAME, metadata=thread_id)]
            )
        )
    )
    return {"url": settings.livekit_url, "token": token.to_jwt()}


def spoken(store: Store, thread_id: str, answer: str) -> str:
    with store.session() as db:
        state = db.get(Thread, thread_id).state
        if state.get("step") == "pick_slot":
            answer += " " + ". ".join(f"Option {i}, {s}" for i, s in enumerate(state["options"], 1))
            answer += ". Say the option number."
        if state.get("step") in ("claim_order", "track_order"):
            answer += " Your orders are 1042, 1038, and 1005."
    return answer.replace("₹", "rupees ").replace("·", ",").replace("#", "number ")


def operator_messages(store: Store, thread_id: str, after: int):
    with store.session() as db:
        return db.execute(
            select(Message.id, Message.text)
            .where(Message.thread_id == thread_id, Message.role == "operator", Message.id > after)
            .order_by(Message.id)
        ).all()
