import { Customer, DeskError, day } from "./desk";
import { seed, retrieve } from "./knowledge";
import { type Context, orderNumber, redact, route, slotIndex } from "./routing";

function reply(
  text: string,
  options: string[] = [],
  context: Context = {},
  sources: string[] = [],
) {
  return { text, options, context, sources };
}

function answer(customer: Customer, q: string, ctx: Context, intent: string) {
  function tool<T>(name: string, action: () => T) {
    const result = action();
    customer.audit("agent", "tool.called", { tool: name });
    return result;
  }
  const requestOptions = ["My requests", "Book a visit"];
  switch (intent) {
    case "blocked":
      return reply(
        "I can only help with your own orders, products and service requests. Please leave out passwords and payment details.",
        seed.suggestions,
      );
    case "hello":
      return reply(
        "Hi, I’m Nova. I can compare products, track orders, file a warranty request or schedule service. What would you like to do?",
        seed.suggestions,
      );
    case "knowledge": {
      const docs = retrieve(q, ctx.product);
      if (!docs.length)
        return reply(
          "I couldn’t find that in the store guides. Try a product name, ask about delivery or speak to a specialist.",
          ["Browse products", "Talk to a human"],
        );
      const product =
        docs.length === 1 && seed.products.includes(docs[0].slug)
          ? docs[0].slug
          : (ctx.product ?? null);
      return reply(
        docs.map((d) => d.body).join("\n\n"),
        ["Compare products", "Delivery policy", "Warranty coverage"],
        { product },
        docs.map((d) => d.title),
      );
    }
    case "abort":
      return reply(
        "Okay, I’ve discarded that request. No changes were made.",
        seed.suggestions,
      );
    case "human": {
      const ref = tool("escalate", () => {
        customer.setStatus("waiting");
        return customer.create(
          "handoff",
          Array.from(q).slice(0, 180).join(""),
          "waiting",
        );
      });
      return reply(
        `I’ve passed this conversation to a human specialist (${ref}). You can add details here while you wait.`,
      );
    }
    case "requests": {
      const lines = tool("requests", () =>
        customer
          .cases()
          .slice(0, 12)
          .map((c) =>
            `${c.id} · ${c.kind[0].toUpperCase() + c.kind.slice(1)} · ${c.status}\n${c.subject} ${c.note}`.trim(),
          ),
      );
      return reply(lines.join("\n\n") || "You have no requests yet.", [
        "Book a visit",
        "Talk to a human",
      ]);
    }
    case "track":
    case "warranty": {
      const number = orderNumber(q) || ctx.number,
        orders = customer.orders();
      const choices = orders.map((o) => "#" + o.number);
      const step = intent === "track" ? "track_order" : "claim_order";
      if (!number) return reply("Which order is this for?", choices, { step });
      const order = tool("track_order", () =>
        orders.find((o) => o.number === number),
      );
      if (!order)
        return reply(
          "I couldn’t find that order in your account. Choose an order below.",
          choices,
          { step },
        );
      if (intent === "track")
        return reply(
          `Order #${number} · ${order.product}\n${order.status}. ${order.detail}`,
          ["My requests", "Warranty claim", "Talk to a human"],
          { number },
        );
      const until = order.warranty_until;
      if (!until)
        return reply(
          "Warranty coverage starts on delivery. This order is still in transit. Choose a delivered order.",
          choices,
          { step },
        );
      if (until < day().iso)
        return reply(
          `Coverage for #${number} ended on ${until}. I can still arrange a service visit.`,
          ["Book a visit", "Talk to a human"],
        );
      return reply(
        `Order #${number} is covered until ${until}. Please describe the problem with your product.`,
        ["The left earbud stopped working", "Cancel"],
        { step: "issue", number },
      );
    }
    case "issue": {
      const size = Array.from(q).length;
      if (size < 5 || size > 300)
        return reply(
          "Please describe the issue in 5–300 characters.",
          ["Cancel"],
          ctx,
        );
      return reply(
        `Submit a warranty claim for #${ctx.number}?\n\n${q}\n\nA specialist will review it before approval.`,
        ["Confirm claim", "Cancel"],
        { step: "confirm_claim", number: ctx.number, problem: q },
      );
    }
    case "confirm_claim":
      return reply(
        tool("submit_claim", () => customer.claim(ctx.number!, ctx.problem!)),
        ["My requests", "Talk to a human"],
      );
    case "book":
    case "move":
    case "cancel_booking": {
      const booking = customer.cases().find((c) => c.slot);
      if (!booking && intent !== "book")
        return reply("You don’t have an active appointment.", ["Book a visit"]);
      if (booking && intent === "cancel_booking")
        return reply(
          `Cancel your appointment on ${booking.slot}?`,
          ["Confirm cancellation", "No"],
          { step: "confirm_cancel", ref: booking.id },
        );
      if (booking && intent === "book")
        return reply(`You already have an appointment on ${booking.slot}.`, [
          "Reschedule appointment",
          "Cancel appointment",
        ]);
      const options = tool("available_slots", () => customer.desk.slots());
      if (!options.length)
        return reply("There are no open appointments in the next two weeks.", [
          "Talk to a human",
        ]);
      return reply(
        "Choose a time at our Indiranagar service desk in Bengaluru. All times are in IST.",
        options,
        { step: "pick_slot", options, ref: booking?.id ?? "" },
      );
    }
    case "pick_slot": {
      const options = ctx.options!;
      const slot = options[slotIndex(q, options)];
      if (!slot)
        return reply("Choose one of the available times.", options, ctx);
      return reply(
        `Confirm your service appointment for ${slot}?`,
        ["Confirm booking", "Cancel"],
        { step: "confirm_booking", slot, ref: ctx.ref },
      );
    }
    case "confirm_booking":
      return reply(
        tool("reserve", () => customer.reserve(ctx.slot!, ctx.ref!)),
        requestOptions,
      );
    case "confirm_cancel":
      return reply(
        tool("cancel_booking", () => customer.cancel(ctx.ref!)),
        requestOptions,
      );
    default:
      throw new DeskError("Invalid route");
  }
}

export function turn(
  customer: Customer,
  text: string,
  requestId: string,
  channel = "chat",
) {
  const start = performance.now();
  const query = redact(text);
  if (!query || Array.from(query).length > 1000)
    throw new DeskError("Message must contain 1–1000 characters.");
  const previous = customer.desk.rows<{ text: string }>(
    "SELECT text FROM messages WHERE thread_id=? AND request_id=? AND role='customer'",
    customer.id,
    requestId,
  )[0];
  if (previous) {
    if (previous.text !== query) throw new DeskError("Request ID already used");
    return;
  }
  const thread = customer.thread();
  customer.message("customer", query, channel, requestId);
  if (thread.status !== "active") {
    customer.audit("customer", "handoff.message", { channel });
    return;
  }
  const ctx: Context = JSON.parse(thread.state);
  const intent = route(query, ctx);
  const node = ["hello", "knowledge", "blocked"].includes(intent)
    ? "knowledge"
    : intent === "human"
      ? "escalation"
      : "action";
  const result = answer(customer, query, ctx, intent);
  if (
    !result.text.trim() ||
    Array.from(result.text).length > 6000 ||
    Array.from(result.text).some((c) => c !== "\n" && c.charCodeAt(0) < 32)
  )
    throw new DeskError("Unsafe agent response");
  customer.db.run("UPDATE threads SET state=? WHERE id=?", [
    JSON.stringify(result.context),
    customer.id,
  ]);
  const meta = {
    intent,
    node,
    valid: true,
    latency_ms: Math.round(performance.now() - start),
    channel,
  };
  customer.audit("agent", "turn.completed", meta);
  customer.message("assistant", result.text, channel, requestId, {
    ...meta,
    options: result.options,
    sources: result.sources,
  });
}
