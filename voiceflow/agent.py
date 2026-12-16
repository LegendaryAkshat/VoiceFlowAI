"""LangGraph orchestrator with durable SQL state and deterministic response validation."""

import asyncio
import logging
import time
from datetime import datetime
from typing import TYPE_CHECKING, TypedDict

from sqlalchemy import select
from sqlalchemy.orm import Session

from .actions import IST, call

if TYPE_CHECKING:
    from .config import Settings
from .db import Case, Message, Order, Store, Thread, audit
from .knowledge import PRODUCTS, compose, retrieve
from .routing import chat_model, order_number, redact, route

SUGGESTIONS = [
    "Browse products",
    "Track my order",
    "Warranty claim",
    "Book a visit",
    "Talk to a human",
]


class Turn(TypedDict, total=False):
    db: Session
    thread: Thread
    query: str
    context: dict
    intent: str
    node: str
    text: str
    options: list[str]
    sources: list[str]
    valid: bool
    direct: bool


def reply(text, choices=None, **state):
    return {"text": text, "options": choices or [], "context": state}


def knowledge(s: Turn, generator=None):
    intent = s["intent"]
    if intent == "blocked":
        return reply(
            "I can only help with your own orders, products and service requests. Please leave out passwords and payment details.",
            SUGGESTIONS,
        )
    if intent == "hello":
        return reply(
            "Hi, I’m Nova. I can compare products, track orders, file a warranty request or schedule service. What would you like to do?",
            SUGGESTIONS,
        )
    docs = retrieve(s["db"], s["query"], s["context"].get("product"))
    if not docs or intent == "unknown":
        return reply(
            "I couldn’t find that in the store guides. Try a product name, ask about delivery or speak to a specialist.",
            ["Browse products", "Talk to a human"],
        )
    product = (
        docs[0].slug if len(docs) == 1 and docs[0].slug in PRODUCTS else s["context"].get("product")
    )
    answer, sources = compose(s["query"], docs, generator)
    result = reply(
        answer,
        ["Compare products", "Delivery policy", "Warranty coverage"],
        product=product,
    )
    return {**result, "sources": sources}


async def escalation(s: Turn):
    result = await call(
        s["db"], s["thread"], "escalate", direct=s.get("direct", False), reason=s["query"][:180]
    )
    return reply(result["text"])


async def action(s: Turn):
    db, thread, q, ctx, intent = s["db"], s["thread"], s["query"], s["context"], s["intent"]

    async def tool(name, **args):
        return await call(db, thread, name, direct=s.get("direct", False), **args)

    if intent == "abort":
        return reply("Okay, I’ve discarded that request. No changes were made.", SUGGESTIONS)
    if intent == "requests":
        return reply((await tool("requests"))["text"], ["Book a visit", "Talk to a human"])
    if intent in ("track", "warranty"):
        number = order_number(q) or ctx.get("number")
        choices = [
            "#" + n
            for n in db.scalars(
                select(Order.number)
                .where(Order.thread_id == thread.id)
                .order_by(Order.number.desc())
            )
        ]
        step = "track_order" if intent == "track" else "claim_order"
        if not number:
            return reply("Which order is this for?", choices, step=step)
        result = await tool("track_order", number=number)
        if result.get("missing"):
            return reply(result["text"], choices, step=step)
        if intent == "track":
            return reply(
                result["text"], ["My requests", "Warranty claim", "Talk to a human"], number=number
            )
        if not result["until"]:
            return reply(
                "Warranty coverage starts on delivery. This order is still in transit. Choose a delivered order.",
                choices,
                step=step,
            )
        if result["until"] < datetime.now(IST).date().isoformat():
            return reply(
                f"Coverage for #{number} ended on {result['until']}. I can still arrange a service visit.",
                ["Book a visit", "Talk to a human"],
            )
        return reply(
            f"Order #{number} is covered until {result['until']}. Please describe the problem with your product.",
            ["The left earbud stopped working", "Cancel"],
            step="issue",
            number=number,
        )
    if intent == "issue":
        if len(q) < 5 or len(q) > 300:
            return reply("Please describe the issue in 5–300 characters.", ["Cancel"], **ctx)
        return reply(
            f"Submit a warranty claim for #{ctx['number']}?\n\n{q}\n\nA specialist will review it before approval.",
            ["Confirm claim", "Cancel"],
            step="confirm_claim",
            number=ctx["number"],
            problem=q,
        )
    if intent == "confirm_claim":
        result = await tool("submit_claim", number=ctx["number"], problem=ctx["problem"])
        return reply(result["text"], ["My requests", "Talk to a human"])
    if intent in ("book", "move", "cancel_booking"):
        booking = db.scalar(select(Case).where(Case.thread_id == thread.id, Case.slot.is_not(None)))
        if intent != "book" and not booking:
            return reply("You don’t have an active appointment.", ["Book a visit"])
        if booking:
            if intent == "cancel_booking":
                return reply(
                    f"Cancel your appointment on {booking.slot}?",
                    ["Confirm cancellation", "No"],
                    step="confirm_cancel",
                    ref=booking.id,
                )
            if intent == "book":
                return reply(
                    f"You already have an appointment on {booking.slot}.",
                    ["Reschedule appointment", "Cancel appointment"],
                )
        options = (await tool("available_slots"))["slots"]
        if not options:
            return reply(
                "There are no open appointments in the next two weeks.", ["Talk to a human"]
            )
        return reply(
            "Choose a time at our Indiranagar service desk in Bengaluru. All times are in IST.",
            options,
            step="pick_slot",
            options=options,
            ref=booking.id if booking else "",
        )
    if intent == "pick_slot":
        selection = q.lower().strip(" .!?").removeprefix("option ")
        names = ["first", "second", "third", "fourth", "fifth", "sixth"]
        spoken = ["one", "two", "three", "four", "five", "six"]
        if selection.isdigit():
            idx = int(selection) - 1
        elif selection in spoken:
            idx = spoken.index(selection)
        elif selection in names:
            idx = names.index(selection)
        else:
            idx = [o.lower() for o in ctx["options"]].index(selection)
        if not 0 <= idx < len(ctx["options"]):
            return reply(
                "Choose one of the available times.",
                ctx["options"],
                **ctx,
            )
        slot = ctx["options"][idx]
        return reply(
            f"Confirm your service appointment for {slot}?",
            ["Confirm booking", "Cancel"],
            step="confirm_booking",
            slot=slot,
            ref=ctx["ref"],
        )
    if intent == "confirm_booking":
        result = await tool("reserve", slot=ctx["slot"], replace=ctx["ref"])
        return reply(result["text"], ["My requests", "Book a visit"])
    if intent == "confirm_cancel":
        result = await tool("cancel_booking", reference=ctx["ref"])
        return reply(result["text"], ["My requests", "Book a visit"])
    raise ValueError("Invalid route")


def validate(s: Turn):
    body = s["text"]
    valid = (
        bool(body.strip())
        and len(body) <= 6000
        and not any(ord(c) < 32 and c != "\n" for c in body)
    )
    if not valid:
        # Raising here rolls back the whole transaction, including any tool writes.
        raise ValueError("Unsafe agent response")
    return {"valid": True}


def route_turn(s: Turn, classifier=None):
    intent = route(s["query"], s["context"], classifier)
    node = "action"
    if intent in ("hello", "knowledge", "unknown", "blocked"):
        node = "knowledge"
    elif intent == "human":
        node = "escalation"
    return {"intent": intent, "node": node}


class BrowserWorkflow:
    """Execute the same nodes in the single-threaded WebAssembly event loop."""

    async def ainvoke(self, state: Turn):
        state.update(route_turn(state))
        state["direct"] = True
        if state["node"] == "knowledge":
            state.update(knowledge(state))
        elif state["node"] == "escalation":
            state.update(await escalation(state))
        else:
            state.update(await action(state))
        state.update(validate(state))
        return state


def workflow(model):
    from langgraph.graph import END, START, StateGraph

    from .outputs import Evidence, Prediction

    classifier = model.with_structured_output(Prediction) if model else None
    generator = model.with_structured_output(Evidence) if model else None

    def answer(s: Turn):
        return knowledge(s, generator)

    def router(s: Turn):
        return route_turn(s, classifier)

    graph = StateGraph(Turn)
    graph.add_node("route", router)
    graph.add_edge(START, "route")
    for name, handler in (("knowledge", answer), ("action", action), ("escalation", escalation)):
        graph.add_node(name, handler)
        graph.add_edge(name, "validate")
    graph.add_conditional_edges("route", lambda s: s["node"], ["knowledge", "action", "escalation"])
    graph.add_node("validate", validate)
    graph.add_edge("validate", END)
    return graph.compile()


class Support:
    def __init__(self, store: Store, settings: "Settings | None"):
        self.store = store
        self.tracer = None
        if settings is None:
            self.graph = BrowserWorkflow()
            return
        self.graph = workflow(chat_model(settings))
        if settings.langfuse_public_key and settings.langfuse_secret_key:
            from langfuse import Langfuse

            self.tracer = Langfuse(
                public_key=settings.langfuse_public_key,
                secret_key=settings.langfuse_secret_key,
                base_url=settings.langfuse_base_url,
            )

    def turn(self, thread_id: str, text: str, request_id: str, channel: str = "chat") -> str:
        return asyncio.run(self.aturn(thread_id, text, request_id, channel))

    async def aturn(self, thread_id: str, text: str, request_id: str, channel: str = "chat") -> str:
        started = time.perf_counter()
        query = redact(" ".join(text.split()))
        if not 1 <= len(query) <= 1000:
            raise ValueError("Message must contain 1–1000 characters.")
        with self.store.write(thread_id) as (db, thread):
            previous = list(
                db.scalars(
                    select(Message)
                    .where(Message.thread_id == thread.id, Message.request_id == request_id)
                    .order_by(Message.id)
                )
            )
            if previous:
                if previous[0].text != query:
                    raise ValueError("Request ID already used")
                return previous[-1].text if previous[-1].role == "assistant" else ""
            db.add(
                Message(
                    thread_id=thread.id,
                    role="customer",
                    text=query,
                    channel=channel,
                    request_id=request_id,
                )
            )
            if thread.status != "active":
                audit(db, thread, "customer", "handoff.message", channel=channel)
                return ""
            result = await self.graph.ainvoke(
                {"db": db, "thread": thread, "query": query, "context": thread.state}
            )
            thread.state = result["context"]
            meta = {
                "intent": result["intent"],
                "node": result["node"],
                "valid": result["valid"],
                "latency_ms": round((time.perf_counter() - started) * 1000),
                "channel": channel,
            }
            audit(db, thread, "agent", "turn.completed", **meta)
            db.add(
                Message(
                    thread_id=thread.id,
                    role="assistant",
                    text=result["text"],
                    channel=channel,
                    request_id=request_id,
                    details={
                        **meta,
                        "options": result["options"],
                        "sources": result.get("sources", []),
                    },
                )
            )
        if self.tracer:
            try:
                with self.tracer.start_as_current_observation(
                    name="support.turn", as_type="agent"
                ) as span:
                    span.update(metadata=meta)
                    span.score(name="validated", value=int(meta["valid"]))
            except Exception:
                logging.getLogger(__name__).warning("Trace export failed")
        return result["text"]
