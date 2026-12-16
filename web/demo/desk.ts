import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { Database, SqlValue } from "sql.js";
import type { Case, Conversation } from "../app/data";
import { seed } from "./knowledge";
import { redact } from "./routing";

export class DeskError extends Error {}
export const now = () => new Date().toISOString().replace("Z", "+00:00");
export const digest = (value: string) =>
  bytesToHex(sha256(new TextEncoder().encode(value)));
const key = (bytes: number) =>
  bytesToHex(crypto.getRandomValues(new Uint8Array(bytes)));
type Ticket = Case & { slot: string | null; order_number: string | null };
type Order = Conversation["orders"][number];
const weekdays = "Sun Mon Tue Wed Thu Fri Sat".split(" ");
const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");

// All appointments and warranty windows use India time, independent of the visitor.
export function day(offset = 0) {
  const d = new Date(Date.now() + (330 + offset * 1440) * 60000);
  const weekday = weekdays[d.getUTCDay()];
  const date =
    String(d.getUTCDate()).padStart(2, "0") +
    " " +
    months[d.getUTCMonth()] +
    " " +
    d.getUTCFullYear();
  return { weekday, date, iso: d.toISOString().slice(0, 10) };
}

export class Desk {
  constructor(readonly db: Database) {
    if (
      !this.rows(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='threads'",
      ).length
    ) {
      for (const statement of seed.schema) db.run(statement);
    }
    for (const a of seed.articles) {
      db.run(
        "INSERT OR REPLACE INTO articles(slug,title,body,keywords,embedding) VALUES (?,?,?,?,?)",
        [a.slug, a.title, a.body, a.keywords, JSON.stringify(a.embedding)],
      );
    }
  }
  rows<T>(sql: string, ...params: SqlValue[]): T[] {
    const result = this.db.exec(sql, params)[0];
    if (!result) return [];
    return result.values.map(
      (row) =>
        Object.fromEntries(result.columns.map((key, i) => [key, row[i]])) as T,
    );
  }

  start() {
    const id = key(12),
      secret = key(32),
      created = now();
    this.db.run(
      "INSERT INTO threads(id,secret_hash,created,updated,state,status) VALUES(?,?,?,?,'{}','active')",
      [id, digest(secret), created, created],
    );
    for (const [
      number,
      product,
      status,
      template,
      offset,
      warranty,
    ] of seed.orders) {
      this.db.run(
        "INSERT INTO orders(thread_id,number,product,status,detail,warranty_until) VALUES(?,?,?,?,?,?)",
        [
          id,
          number,
          product,
          status,
          template.replace("{date}", day(offset).date),
          warranty === null ? null : day(warranty).iso,
        ],
      );
    }
    new Customer(this, id).audit("customer", "session.started");
    return { id, secret };
  }

  queue() {
    const cases = this
      .rows<Ticket>(`SELECT * FROM cases WHERE kind IN ('warranty','handoff')
      ORDER BY status IN ('pending','waiting','assigned') DESC, created DESC LIMIT 200`);
    const [stats] = this
      .rows(`SELECT (SELECT COUNT(*) FROM threads) conversations,
      (SELECT COUNT(*) FROM messages) messages, (SELECT COUNT(*) FROM cases) requests`);
    return { cases, stats };
  }

  slots() {
    const taken = new Set(
      this.rows<{ slot: string }>(
        "SELECT slot FROM cases WHERE slot IS NOT NULL",
      ).map((c) => c.slot),
    );
    const result: string[] = [];
    for (let i = 1; i <= 14; i++) {
      const { weekday, date } = day(i);
      if (weekday === "Sun") continue;
      for (const time of seed.times) {
        const slot = `${weekday}, ${date} at ${time} IST`;
        if (!taken.has(slot)) result.push(slot);
        if (result.length === 6) return result;
      }
    }
    return result;
  }
}

export class Customer {
  constructor(
    readonly desk: Desk,
    readonly id: string,
  ) {}
  get db() {
    return this.desk.db;
  }
  thread() {
    return this.desk.rows<{
      id: string;
      secret_hash: string;
      created: string;
      status: string;
      state: string;
    }>("SELECT * FROM threads WHERE id=?", this.id)[0];
  }
  orders() {
    return this.desk.rows<Order>(
      "SELECT * FROM orders WHERE thread_id=? ORDER BY number DESC",
      this.id,
    );
  }
  cases() {
    return this.desk.rows<Ticket>(
      "SELECT * FROM cases WHERE thread_id=? ORDER BY created DESC",
      this.id,
    );
  }
  snapshot() {
    const thread = this.thread();
    if (!thread) throw new DeskError("Conversation not found");
    const messages = this.desk.rows<{ details: string }>(
      "SELECT * FROM messages WHERE thread_id=? ORDER BY id DESC LIMIT 200",
      this.id,
    );
    const events = this.desk.rows<{ data: string }>(
      "SELECT * FROM events WHERE thread_id=? ORDER BY id DESC LIMIT 100",
      this.id,
    );
    return {
      id: this.id,
      status: thread.status,
      created: thread.created,
      orders: this.orders(),
      cases: this.cases(),
      messages: messages
        .reverse()
        .map((m) => ({ ...m, details: JSON.parse(m.details) })),
      events: events.map((e) => ({ ...e, data: JSON.parse(e.data) })),
    };
  }
  audit(actor: string, action: string, data: object = {}) {
    this.db.run(
      "INSERT INTO events(thread_id,created,actor,action,data) VALUES(?,?,?,?,?)",
      [this.id, now(), actor, action, JSON.stringify(data)],
    );
  }
  message(
    role: string,
    text: string,
    channel = "chat",
    request: string | null = null,
    details: object = {},
  ) {
    this.db.run(
      "INSERT INTO messages(thread_id,role,text,channel,created,request_id,details) VALUES(?,?,?,?,?,?,?)",
      [this.id, role, text, channel, now(), request, JSON.stringify(details)],
    );
    this.db.run("UPDATE threads SET updated=? WHERE id=?", [now(), this.id]);
  }
  create(
    kind: Ticket["kind"],
    subject: string,
    status: string,
    number: string | null = null,
  ) {
    const id = kind[0].toUpperCase() + "-" + key(4).toUpperCase();
    this.db.run(
      `INSERT INTO cases(id,thread_id,kind,subject,status,created,slot,order_number,note)
      VALUES(?,?,?,?,?,?,?,?,'')`,
      [
        id,
        this.id,
        kind,
        subject,
        status,
        now(),
        kind === "appointment" ? subject : null,
        number,
      ],
    );
    this.audit("agent", "case.created", { case_id: id, kind, status });
    return id;
  }
  setStatus(status: string) {
    this.db.run("UPDATE threads SET status=? WHERE id=?", [status, this.id]);
  }
  reserve(slot: string, replace: string) {
    const current = this.cases().find((c) => c.slot);
    if ((current?.id ?? "") !== replace)
      return "Please check your current appointment in My requests before booking another.";
    if (!this.desk.slots().includes(slot))
      return "That time is no longer available. Please choose a new appointment.";
    let id = replace;
    if (current) {
      this.db.run(
        "UPDATE cases SET slot=?,subject=? WHERE id=? AND thread_id=?",
        [slot, slot, id, this.id],
      );
      this.audit("agent", "appointment.moved", { case_id: id });
    } else id = this.create("appointment", slot, "booked");
    return `Appointment ${id} confirmed for ${slot}. Bring your device and invoice to the Indiranagar service desk in Bengaluru.`;
  }
  cancel(id: string) {
    this.db.run(
      "UPDATE cases SET status='cancelled',slot=NULL WHERE id=? AND thread_id=? AND slot IS NOT NULL",
      [id, this.id],
    );
    if (!this.db.getRowsModified())
      return "There is no active appointment to cancel.";
    this.audit("agent", "appointment.cancelled", { case_id: id });
    return `Appointment ${id} has been cancelled.`;
  }
  claim(number: string, problem: string) {
    const order = this.orders().find((o) => o.number === number);
    if (!order?.warranty_until || order.warranty_until < day().iso)
      return "This order is outside the warranty window. I can arrange a service visit.";
    const existing = this.cases().find(
      (c) => c.kind === "warranty" && c.order_number === number,
    );
    if (existing)
      return `Claim ${existing.id} is already ${existing.status}. You can check it in My requests.`;
    const id = this.create(
      "warranty",
      `#${number} · ${order.product} — ${problem}`,
      "pending",
      number,
    );
    return `Warranty claim ${id} is pending specialist review. I’ll post their decision here.`;
  }
  decide(id: string, verb: string, input = "") {
    const ticket = this.cases().find((c) => c.id === id);
    if (!ticket) throw new DeskError("Request not found");
    const note = redact(Array.from(input).slice(0, 500).join(""));
    if ((verb === "reject" || verb === "reply") && !note)
      throw new DeskError("Please provide a message");
    let message = "",
      status = ticket.status;
    if (
      ticket.kind === "warranty" &&
      status === "pending" &&
      ["approve", "reject"].includes(verb)
    ) {
      status = verb === "approve" ? "approved" : "rejected";
      message = `Warranty claim ${id} was ${status}.`;
    } else if (
      ticket.kind === "handoff" &&
      status === "waiting" &&
      verb === "accept"
    ) {
      status = "assigned";
      this.setStatus("human");
      message = "A specialist has joined the conversation.";
    } else if (
      ticket.kind === "handoff" &&
      status === "assigned" &&
      ["reply", "resolve"].includes(verb)
    ) {
      if (verb === "resolve") {
        status = "resolved";
        this.setStatus("active");
        message = "This handoff is resolved. Nova is available again.";
      }
    } else throw new DeskError("That action is unavailable for this request");
    this.db.run("UPDATE cases SET status=?,note=? WHERE thread_id=? AND id=?", [
      status,
      note,
      this.id,
      id,
    ]);
    this.message("operator", (message + " " + note).trim());
    this.audit("operator", "case." + verb, { case_id: id, status });
  }
}
