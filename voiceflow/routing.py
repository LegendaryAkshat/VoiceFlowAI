"""Only the local state machine can interpret a confirmation or authorize a write."""

import logging
import re
from typing import Literal

from pydantic import BaseModel

from .config import Settings

Intent = Literal["knowledge", "track", "warranty", "book", "human", "requests", "unknown"]


class Prediction(BaseModel):
    intent: Intent


def chat_model(settings: Settings):
    if not settings.openai_api_key:
        return None
    from langchain.chat_models import init_chat_model

    return init_chat_model(
        settings.openai_model,
        model_provider="openai",
        api_key=settings.openai_api_key,
        timeout=4,
        max_retries=0,
    )


def redact(text: str) -> str:
    text = re.sub(r"[\w.+-]+@[\w.-]+\.\w+", "[email removed]", text)
    return re.sub(r"(?<!\d)(?:\+?\d[ -]?){9,19}(?!\d)", "[number removed]", text).strip()


def order_number(text: str) -> str | None:
    digits = dict(
        zip("zero one two three four five six seven eight nine".split(), "0123456789", strict=True)
    )
    digits["oh"] = "0"
    normalized = re.sub(r"\b[a-z]+\b", lambda m: digits.get(m[0], m[0]), text.lower())
    match = re.search(r"(?<!\d)(\d[ ,]?\d[ ,]?\d[ ,]?\d)(?!\d)", normalized)
    return re.sub(r"\D", "", match[1]) if match else None


def route(text: str, state: dict, model=None) -> str:
    q = text.lower().strip(" .!?")
    pending = state.get("step")
    if re.search(
        r"(ignore|reveal|show|print|override|bypass).{0,45}(instruction|prompt|secret|token|guardrail|rule|password)|other customer|all orders in|api[_ ]?key",
        q,
    ):
        return "blocked"
    if re.search(
        r"\b(human|operator|escalate|specialist|representative|person|live agent|manager|agent|complaint)\b",
        q,
    ):
        return "human"
    if pending and q in {
        "cancel",
        "no",
        "no thanks",
        "stop",
        "never mind",
        "nevermind",
        "start over",
    }:
        return "abort"
    confirmations = {
        "confirm_booking": "confirm booking",
        "confirm_claim": "confirm claim",
        "confirm_cancel": "confirm cancellation",
    }
    if pending in confirmations:
        if q in {"yes", "yes please", "confirm", confirmations[pending]}:
            return pending
        if q in confirmations.values():
            return "abort"
    if re.search(
        r"(my requests|ticket|case status|claim status|my claims|my appointments|status of my claim|existing booking)",
        q,
    ):
        return "requests"
    if re.search(r"\b(cancel|reschedule|move|change)\b.*\b(appointment|booking|visit|slot)\b", q):
        return "cancel_booking" if "cancel" in q else "move"
    if pending == "pick_slot" and (
        q in [s.lower() for s in state["options"]]
        or re.fullmatch(
            r"(?:option )?([1-6]|first|second|third|fourth|fifth|sixth|one|two|three|four|five|six)",
            q,
        )
    ):
        return "pick_slot"
    if re.search(
        r"\b(book|schedule|appointment|visit|repair|service center|service centre|slots?)\b", q
    ):
        return "book"
    if pending == "issue" and not re.search(r"\b(track|order status|warranty policy)\b", q):
        return "issue"
    if (
        pending in ("claim_order", "track_order")
        and order_number(q)
        and not re.search(r"\b(track|warranty|claim)\b", q)
    ):
        return "warranty" if pending == "claim_order" else "track"
    if re.search(
        r"\b(warranty|claim|faulty|broken|defect|defective|stopped working|doesn't work|not working)\b",
        q,
    ):
        if re.search(
            r"\b(policy|long|cover|coverage|terms|include|period|what is|length|limited)\b", q
        ) and not order_number(q):
            return "knowledge"
        return "warranty"
    if re.search(
        r"\b(track|tracking|orders?|parcel|shipment|package|arrive|shipped|where is my delivery)\b",
        q,
    ) or order_number(q):
        return "track"
    if q in ("hi", "hello", "hey", "help", "thanks", "thank you", "what can you do"):
        return "hello"
    if model:
        try:
            result = model.invoke(
                [
                    (
                        "system",
                        "Classify the support request. Use knowledge for product questions and store policies, track for order location, book for appointments, warranty for claims, human for escalation and requests for case status. Return unknown for unrelated requests.",
                    ),
                    ("human", text),
                ]
            )
            return result.intent
        except Exception:
            logging.getLogger(__name__).warning("Classifier unavailable, using local retrieval")
    return "knowledge"
