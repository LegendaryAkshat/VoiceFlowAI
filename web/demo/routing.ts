// Local rules for the static demo. Confirmations apply only to the active step.
export type Context = {
  step?: string;
  number?: string;
  product?: string | null;
  problem?: string;
  options?: string[];
  ref?: string;
  slot?: string;
};
export function redact(text: string) {
  return text
    .trim()
    .replace(/\s+/gu, " ")
    .replace(
      /[\p{L}\p{N}_.+-]+@[\p{L}\p{N}_.-]+\.[\p{L}\p{N}_]+/gu,
      "[email removed]",
    )
    .replace(
      /(?<!\p{Nd})(?:\+?\p{Nd}[ -]?){9,19}(?!\p{Nd})/gu,
      "[number removed]",
    )
    .trim();
}
const digits = "zero one two three four five six seven eight nine".split(" ");
export function orderNumber(text: string) {
  const normalized = text
    .toLowerCase()
    .replace(/\b[a-z]+\b/g, (word) =>
      word === "oh"
        ? "0"
        : digits.includes(word)
          ? String(digits.indexOf(word))
          : word,
    );
  return normalized
    .match(/(?<!\d)(\d[ ,]?\d[ ,]?\d[ ,]?\d)(?!\d)/)?.[1]
    .replace(/\D/g, "");
}
const normalize = (text: string) =>
  text.toLowerCase().replace(/^[ .!?]+|[ .!?]+$/g, "");
export function slotIndex(query: string, choices: string[]) {
  const q = normalize(query).replace(/^option /, "");
  for (const names of [
    "1 2 3 4 5 6",
    "first second third fourth fifth sixth",
    "one two three four five six",
  ]) {
    const i = names.split(" ").indexOf(q);
    if (i !== -1) return i;
  }
  return choices.findIndex((option) => option.toLowerCase() === q);
}
const confirmations: Record<string, string> = {
  confirm_booking: "confirm booking",
  confirm_claim: "confirm claim",
  confirm_cancel: "confirm cancellation",
};
export function route(query: string, state: Context) {
  const q = normalize(query),
    pending = state.step;
  if (
    /(ignore|reveal|show|print|override|bypass).{0,45}(instruction|prompt|secret|token|guardrail|rule|password)|other customer|all orders in|api[_ ]?key/.test(
      q,
    )
  )
    return "blocked";
  if (
    /\b(human|operator|escalate|specialist|representative|person|live agent|manager|agent|complaint)\b/.test(
      q,
    )
  )
    return "human";
  if (
    pending &&
    [
      "cancel",
      "no",
      "no thanks",
      "stop",
      "never mind",
      "nevermind",
      "start over",
    ].includes(q)
  )
    return "abort";
  if (pending && Object.hasOwn(confirmations, pending)) {
    if (["yes", "yes please", "confirm", confirmations[pending]].includes(q))
      return pending;
    if (Object.values(confirmations).includes(q)) return "abort";
  }
  if (
    /my requests|ticket|case status|claim status|my claims|my appointments|status of my claim|existing booking/.test(
      q,
    )
  )
    return "requests";
  if (
    /\b(cancel|reschedule|move|change)\b.*\b(appointment|booking|visit|slot)\b/.test(
      q,
    )
  )
    return q.includes("cancel") ? "cancel_booking" : "move";
  if (pending === "pick_slot" && slotIndex(q, state.options!) !== -1)
    return "pick_slot";
  if (
    /\b(book|schedule|appointment|visit|repair|service center|service centre|slots?)\b/.test(
      q,
    )
  )
    return "book";
  if (
    pending === "issue" &&
    !/\b(track|order status|warranty policy)\b/.test(q)
  )
    return "issue";
  const number = orderNumber(q);
  if (
    (pending === "claim_order" || pending === "track_order") &&
    number &&
    !/\b(track|warranty|claim)\b/.test(q)
  )
    return pending === "claim_order" ? "warranty" : "track";
  if (
    /\b(warranty|claim|faulty|broken|defect|defective|stopped working|doesn't work|not working)\b/.test(
      q,
    )
  ) {
    if (
      !number &&
      /\b(policy|long|cover|coverage|terms|include|period|what is|length|limited)\b/.test(
        q,
      )
    )
      return "knowledge";
    return "warranty";
  }
  if (
    number ||
    /\b(track|tracking|orders?|parcel|shipment|package|arrive|shipped|where is my delivery)\b/.test(
      q,
    )
  )
    return "track";
  if (
    [
      "hi",
      "hello",
      "hey",
      "help",
      "thanks",
      "thank you",
      "what can you do",
    ].includes(q)
  )
    return "hello";
  return "knowledge";
}
