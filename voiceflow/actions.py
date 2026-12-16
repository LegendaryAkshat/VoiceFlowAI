"""Per-turn MCP server. Identity and transaction are bound outside model arguments."""

from datetime import datetime, timedelta
from secrets import token_hex
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .db import Case, Order, Thread, audit

IST = ZoneInfo("Asia/Kolkata")


def seed_orders(db: Session, thread: Thread):
    today = datetime.now(IST).date()
    for number, product, status, detail, days in [
        (
            "1042",
            "Arc Pro headphones",
            "In transit",
            f"Left Bengaluru hub. Expected delivery {(today + timedelta(days=2)):%d %b %Y} by 8 PM IST. Tracking ID NX1042IN.",
            None,
        ),
        (
            "1038",
            "Dot Air earbuds",
            "Delivered",
            f"Delivered {(today - timedelta(days=32)):%d %b %Y}.",
            333,
        ),
        (
            "1005",
            "Beam Mini speaker",
            "Delivered",
            f"Delivered {(today - timedelta(days=405)):%d %b %Y}.",
            -40,
        ),
    ]:
        db.add(
            Order(
                thread_id=thread.id,
                number=number,
                product=product,
                status=status,
                detail=detail,
                warranty_until=(today + timedelta(days=days)).isoformat()
                if days is not None
                else None,
            )
        )


def slots(db: Session) -> list[str]:
    today = datetime.now(IST).date()
    taken = set(db.scalars(select(Case.slot).where(Case.slot.is_not(None))))
    return [
        f"{day:%a, %d %b %Y} at {time} IST"
        for i in range(1, 15)
        if (day := today + timedelta(days=i)).weekday() != 6
        for time in ("10:00 AM", "02:00 PM", "04:30 PM")
        if f"{day:%a, %d %b %Y} at {time} IST" not in taken
    ][:6]


def business_tools(db: Session, thread: Thread):
    """Bind customer identity before exposing tools to either runtime."""
    owned = Case.thread_id == thread.id

    def new_case(kind, subject, status, **fields):
        case = Case(
            id=kind[0].upper() + "-" + token_hex(4).upper(),
            kind=kind,
            thread_id=thread.id,
            subject=subject,
            status=status,
            **fields,
        )
        db.add(case)
        db.flush()
        audit(db, thread, "agent", "case.created", case_id=case.id, kind=kind, status=status)
        return case.id

    def track_order(number: str) -> dict[str, object]:
        """Fetch an order owned by the current customer."""
        order = db.get(Order, (thread.id, number))
        if not order:
            return {
                "text": "I couldn’t find that order in your account. Choose an order below.",
                "missing": True,
            }
        return {
            "text": f"Order #{number} · {order.product}\n{order.status}. {order.detail}",
            "status": order.status,
            "until": order.warranty_until,
        }

    def submit_claim(number: str, problem: str) -> dict[str, object]:
        """Submit an eligible manufacturing issue for manual review."""
        order = db.get(Order, (thread.id, number))
        if (
            not order
            or not order.warranty_until
            or order.warranty_until < datetime.now(IST).date().isoformat()
        ):
            return {
                "text": "This order is outside the warranty window. I can arrange a service visit."
            }
        existing = db.scalar(
            select(Case).where(owned, Case.order_number == number, Case.kind == "warranty")
        )
        if existing:
            return {
                "text": f"Claim {existing.id} is already {existing.status}. You can check it in My requests."
            }
        ref = new_case(
            "warranty", f"#{number} · {order.product} — {problem}", "pending", order_number=number
        )
        return {
            "text": f"Warranty claim {ref} is pending specialist review. I’ll post their decision here."
        }

    def available_slots() -> dict[str, object]:
        """Return the next six open service appointments in India time."""
        return {"slots": slots(db)}

    def reserve(slot: str, replace: str = "") -> dict[str, object]:
        """Atomically reserve an offered slot, optionally moving an existing booking."""
        existing = db.scalar(select(Case).where(owned, Case.slot.is_not(None)))
        if (existing and existing.id != replace) or (replace and not existing):
            return {
                "text": "Please check your current appointment in My requests before booking another."
            }
        if slot not in slots(db):
            return {"text": "That time is no longer available. Please choose a new appointment."}
        try:
            with db.begin_nested():
                if existing:
                    existing.slot = slot
                    existing.subject = slot
                    ref = existing.id
                    audit(db, thread, "agent", "appointment.moved", case_id=ref)
                else:
                    ref = new_case("appointment", slot, "booked", slot=slot)
        except IntegrityError:
            return {"text": "That time was just taken. Please choose another appointment."}
        return {
            "text": f"Appointment {ref} confirmed for {slot}. Bring your device and invoice to the Indiranagar service desk in Bengaluru."
        }

    def cancel_booking(reference: str) -> dict[str, object]:
        """Cancel the customer's active reservation."""
        case = db.scalar(select(Case).where(owned, Case.id == reference, Case.slot.is_not(None)))
        if not case:
            return {"text": "There is no active appointment to cancel."}
        case.slot, case.status = None, "cancelled"
        audit(db, thread, "agent", "appointment.cancelled", case_id=case.id)
        return {"text": f"Appointment {reference} has been cancelled."}

    def escalate(reason: str) -> dict[str, object]:
        """Pause automation and route this conversation to the operator queue."""
        thread.status = "waiting"
        ref = new_case("handoff", reason, "waiting")
        return {
            "text": f"I’ve passed this conversation to a human specialist ({ref}). You can add details here while you wait."
        }

    def requests() -> dict[str, object]:
        """List case references, status and specialist notes."""
        items = db.scalars(select(Case).where(owned).order_by(Case.created.desc()).limit(12))
        lines = [
            f"{c.id} · {c.kind.title()} · {c.status}\n{c.subject} {c.note}".strip() for c in items
        ]
        return {"text": "\n\n".join(lines) or "You have no requests yet."}

    return {
        fn.__name__: fn
        for fn in (
            track_order,
            submit_claim,
            available_slots,
            reserve,
            cancel_booking,
            escalate,
            requests,
        )
    }


async def call(
    db: Session, thread: Thread, tool: str, *, direct=False, **arguments
) -> dict[str, object]:
    tools = business_tools(db, thread)
    if direct:
        data = tools[tool](**arguments)
    else:
        from mcp.server.fastmcp import FastMCP
        from mcp.shared.memory import create_connected_server_and_client_session

        server = FastMCP("VoiceFlow service desk", log_level="WARNING")
        for func in tools.values():
            server.add_tool(func)
        async with create_connected_server_and_client_session(server) as client:
            result = await client.call_tool(tool, arguments)
            if result.isError or result.structuredContent is None:
                raise RuntimeError(f"Tool failed: {tool}")
            data = result.structuredContent
    audit(db, thread, "agent", "tool.called", tool=tool)
    return data
