"use client";
import { useEffect, useState } from "react";
import {
  Activity,
  ArrowUpRight,
  AudioLines,
  BookOpen,
  CalendarDays,
  Check,
  ChevronRight,
  Clock3,
  Headphones,
  Headset,
  Mic,
  Package,
  Radio,
  Search,
  ShieldCheck,
  UserRound,
  Volume2,
  Square,
  Workflow,
  X,
} from "lucide-react";
import {
  api,
  errorText,
  label,
  time,
  type Article,
  type Case,
  type Conversation,
  type Desk,
  type Entry,
  type Health,
} from "./data";

export function Transcript({
  data,
  operator = false,
  play,
  playing,
}: {
  data: Conversation;
  operator?: boolean;
  play?: (entry: Entry) => void;
  playing?: number;
}) {
  return (
    <div className="transcript">
      {data.messages.map((m) => {
        const user = m.role === "customer";
        return (
          <div key={m.id} className={"message " + m.role}>
            <div className="byline">
              {!user &&
                (m.role === "operator" ? (
                  <Headset size={15} />
                ) : (
                  <AudioLines size={16} />
                ))}
              {user
                ? operator
                  ? "Customer"
                  : "You"
                : m.role === "operator"
                  ? "Specialist"
                  : "Nova"}{" "}
              <time>{time(m.created)}</time>
              {m.channel === "voice" && <Mic size={12} />}
              {!user && play && (
                <button
                  className="replay"
                  aria-label={playing === m.id ? "Stop playback" : "Play reply"}
                  title={playing === m.id ? "Stop playback" : "Play reply"}
                  onClick={() => play(m)}
                >
                  {playing === m.id ? (
                    <Square size={14} />
                  ) : (
                    <Volume2 size={16} />
                  )}
                </button>
              )}
            </div>
            <div className="bubble">{m.text}</div>
            {!!m.details.sources?.length && (
              <div className="sources">
                <BookOpen size={13} />
                {m.details.sources.join(" · ")}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function Inspector({
  data,
  health,
  send,
  close,
}: {
  data: Conversation;
  health: Health;
  send: (s: string) => void;
  close: () => void;
}) {
  const [activity, setActivity] = useState(false);
  const last = data.messages
    .filter((m) => m.role === "assistant")
    .at(-1)?.details;
  const [order, setOrder] = useState("");
  return (
    <aside className="inspector">
      <div className="inspect-head">
        <b>Session details</b>
        <button
          className="icon"
          aria-label="Close session details"
          onClick={close}
        >
          <X />
        </button>
      </div>
      <div className="tabs">
        <button
          className={!activity ? "selected" : ""}
          onClick={() => setActivity(false)}
        >
          Overview
        </button>
        <button
          className={activity ? "selected" : ""}
          onClick={() => setActivity(true)}
        >
          Activity <small>{data.events.length}</small>
        </button>
      </div>
      {activity ? (
        <div className="events">
          {data.events.map((e) => (
            <div key={e.id}>
              <Clock3 size={14} />
              <div>
                <strong>{label(e.action)}</strong>
                <p>
                  {e.actor} · {time(e.created)}
                </p>
                {Object.entries(e.data).map(([k, v]) => (
                  <span key={k}>
                    {label(k)} · {String(v)}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <>
          <section>
            <h3>Customer</h3>
            <div className="customerCard">
              <div className="avatar">AM</div>
              <div>
                <b>Aarav Mehta</b>
                <p>Demo customer</p>
              </div>
            </div>
            <div className="row">
              <span>Location</span>
              <b>Bengaluru, IN</b>
            </div>
            <div className="row">
              <span>Customer ID</span>
              <code>CU-{data.id.slice(0, 6).toUpperCase()}</code>
            </div>
          </section>
          <section>
            <h3>
              Recent orders <small>{data.orders.length}</small>
            </h3>
            {data.orders.map((o, i) => (
              <div key={o.number}>
                <button
                  className="order"
                  aria-expanded={order === o.number}
                  onClick={() => setOrder(order === o.number ? "" : o.number)}
                >
                  <span className={"square color" + i}>
                    {i === 0 ? (
                      <Headphones />
                    ) : i === 1 ? (
                      <AudioLines />
                    ) : (
                      <Radio />
                    )}
                  </span>
                  <div>
                    <b>{o.product}</b>
                    <p>
                      #{o.number}{" "}
                      <span className={i === 0 ? "blue" : "green"}>
                        · {o.status}
                      </span>
                    </p>
                  </div>
                  <ChevronRight size={14} />
                </button>
                {order === o.number && (
                  <div className="orderDetail">
                    {o.detail}{" "}
                    {o.warranty_until &&
                      "Warranty until " + o.warranty_until + "."}
                    <button
                      className="link"
                      onClick={() =>
                        send(
                          (i ? "Warranty claim #" : "Track order #") + o.number,
                        )
                      }
                    >
                      {i ? "Check warranty" : "Track order"}
                      <ArrowUpRight size={13} />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </section>
          <section>
            <h3>Agent status</h3>
            <div className="row">
              <span>
                <Workflow />
                {health.runtime ? "Runtime" : "Orchestrator"}
              </span>
              <b>
                {health.runtime === "browser"
                  ? "Python · WASM"
                  : health.runtime === "sqlite"
                    ? "SQLite · WASM"
                    : "LangGraph"}
              </b>
            </div>
            <div className="row">
              <span>
                <Mic />
                Voice engine
              </span>
              <b>{health.voice === "browser" ? "Browser" : "LiveKit"}</b>
            </div>
            <div className="row">
              <span>
                <Activity />
                Last route
              </span>
              <b>{last?.node ?? "Idle"}</b>
            </div>
            <div className="row">
              <span>
                <Clock3 />
                Response time
              </span>
              <b>{last?.latency_ms != null ? last.latency_ms + " ms" : "—"}</b>
            </div>
          </section>
        </>
      )}
    </aside>
  );
}

export function Requests({
  data,
  send,
}: {
  data: Conversation;
  send: (s: string) => void;
}) {
  return (
    <div className="scroll page">
      <h1>My requests</h1>
      <p>Service history for the current demo customer</p>
      <div className="stack">
        {data.cases.map((c) => (
          <article key={c.id}>
            <div className="caseTitle">
              {c.kind === "appointment" ? (
                <CalendarDays />
              ) : c.kind === "warranty" ? (
                <ShieldCheck />
              ) : (
                <Headset />
              )}
              <b>{c.kind}</b>
              <code>{c.id}</code>
              <span className="pill">{c.status}</span>
            </div>
            <p>{c.subject}</p>
            {c.note && <p>Specialist · {c.note}</p>}
            {c.status === "booked" && (
              <div className="choices">
                <button onClick={() => send("Reschedule appointment")}>
                  Reschedule
                </button>
                <button onClick={() => send("Cancel appointment")}>
                  Cancel appointment
                </button>
              </div>
            )}
          </article>
        ))}
        {!data.cases.length && (
          <article>
            <Package />
            <h2>No requests yet</h2>
            <p>Appointments, warranty claims and handoffs will appear here.</p>
            <div className="choices">
              <button onClick={() => send("Book a visit")}>Book a visit</button>
              <button onClick={() => send("Warranty claim")}>
                Warranty claim
              </button>
            </div>
          </article>
        )}
      </div>
    </div>
  );
}

export function Knowledge({ send }: { send: (s: string) => void }) {
  const [items, setItems] = useState<Article[]>([]);
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    api<Article[]>("catalog")
      .then(setItems)
      .catch((e) => setError(errorText(e)));
  }, []);
  const filtered = items.filter((i) =>
    (i.title + " " + i.body).toLowerCase().includes(search.toLowerCase()),
  );
  return (
    <div className="scroll page">
      <h1>Knowledge base</h1>
      <p>Product specs and policies used by Nova</p>
      <label className="search">
        <Search />
        <input
          placeholder="Search guides"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </label>
      <div className="library">
        {filtered.map((i) => (
          <article key={i.slug}>
            <BookOpen />
            <h2>{i.title}</h2>
            <p>{i.body}</p>
            <button
              className="link"
              onClick={() => send("Tell me about " + i.title)}
            >
              Ask Nova <ArrowUpRight size={14} />
            </button>
          </article>
        ))}
      </div>
      {error || (!filtered.length && "No matching guides.")}
    </div>
  );
}

export function Operator({ health }: { health: Health }) {
  const [token, setToken] = useState(health.demo_access ? "demo-operator" : "");
  const [password, setPassword] = useState("");
  const [desk, setDesk] = useState<Desk>();
  const [current, setCurrent] = useState<Case>();
  const [data, setData] = useState<Conversation>();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [history, setHistory] = useState(false);
  useEffect(() => {
    if (!token || busy) return;
    let live = true;
    const poll = async () => {
      try {
        const d = await api<Desk>("desk", token);
        const thread = current
          ? await api<Conversation>("desk/" + current.thread_id, token)
          : undefined;
        if (live) {
          setDesk(d);
          setData(thread);
        }
      } catch (e) {
        if (live) {
          setError(errorText(e));
          setToken("");
        }
      }
    };
    void poll();
    const id = setInterval(poll, 2500);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [token, current, refresh, busy]);
  const selected = data?.cases.find((c) => c.id === current?.id) ?? current;
  async function act(action: string) {
    if (!selected || busy) return;
    setBusy(true);
    setError("");
    try {
      setData(
        await api<Conversation>(
          "desk/" + selected.thread_id + "/" + selected.id,
          token,
          { action, note },
        ),
      );
      setNote("");
      setRefresh((v) => v + 1);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const open = (c: Case) =>
    ["waiting", "pending", "assigned"].includes(c.status);
  const items = desk?.cases.filter((c) => open(c) !== history);
  return (
    <div className="scroll page desk">
      <h1>Operator desk</h1>
      <p>
        {health.demo_access
          ? "Demo operator access · synthetic conversations"
          : "Review warranty requests and respond to escalations"}
      </p>
      {error && (
        <div role="alert" className="warning">
          {error}
        </div>
      )}
      {!token ? (
        <form
          className="search"
          onSubmit={(e) => {
            e.preventDefault();
            setToken(password);
            setPassword("");
            setError("");
          }}
        >
          <UserRound />
          <input
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Operator token"
          />
          <button>Sign in</button>
        </form>
      ) : (
        <>
          <div className="stats">
            {Object.entries(desk?.stats ?? {}).map(([k, v]) => (
              <div key={k}>
                <b>{v}</b>
                {k}
              </div>
            ))}
          </div>
          <div className="deskGrid">
            <div>
              <div className="tabs">
                <button
                  className={!history ? "selected" : ""}
                  onClick={() => setHistory(false)}
                >
                  Open queue
                </button>
                <button
                  className={history ? "selected" : ""}
                  onClick={() => setHistory(true)}
                >
                  History
                </button>
              </div>
              {items?.map((c) => (
                <button
                  key={c.id}
                  className={
                    "ticket " + (c.id === current?.id ? "current" : "")
                  }
                  onClick={() => {
                    if (busy || current?.id === c.id) return;
                    setCurrent(c);
                    setData(undefined);
                    setNote("");
                    setError("");
                  }}
                >
                  <b>
                    {c.kind} · {c.id}
                  </b>
                  <p>{c.subject}</p>
                  <span className="pill">{c.status}</span>
                </button>
              ))}
              {!items?.length && <p className="empty">No requests here.</p>}
            </div>
            <article>
              {selected && data ? (
                <>
                  <div className="caseTitle">
                    <Headset />
                    <b>{selected.kind}</b>
                    <code>{selected.id}</code>
                    <span className="pill">{selected.status}</span>
                  </div>
                  <div className="review">
                    <Transcript data={data} operator />
                  </div>
                  {open(selected) && (
                    <>
                      <textarea
                        aria-label="Operator message"
                        disabled={busy}
                        value={note}
                        maxLength={500}
                        onChange={(e) => setNote(e.target.value)}
                        placeholder="Message to customer"
                      />
                      <div className="choices">
                        {(selected.status === "pending"
                          ? ["approve", "reject"]
                          : selected.status === "waiting"
                            ? ["accept"]
                            : ["reply", "resolve"]
                        ).map((action) => (
                          <button
                            key={action}
                            disabled={
                              busy ||
                              (!note.trim() &&
                                ["reject", "reply"].includes(action))
                            }
                            onClick={() => act(action)}
                          >
                            {action === "approve" && <Check size={14} />}
                            {action[0].toUpperCase() + action.slice(1)}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </>
              ) : (
                <>
                  <Headset />
                  <h2>Review a request</h2>
                  <p>
                    Select a case to read its conversation and take action. Open
                    a warranty claim or request a specialist in Support studio
                    to try it.
                  </p>
                </>
              )}
            </article>
          </div>
        </>
      )}
    </div>
  );
}
