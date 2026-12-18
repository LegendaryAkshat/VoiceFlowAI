"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  ArrowUp,
  AudioLines,
  BookOpen,
  CalendarDays,
  ChevronRight,
  CircleHelp,
  ClipboardList,
  Headset,
  Menu,
  MessageCircle,
  MessageSquare,
  Mic,
  Package,
  PanelRight,
  PhoneOff,
  Plus,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import {
  api,
  errorText,
  type Account,
  type Conversation,
  type Entry,
  type Health,
} from "./data";
import { Orb } from "./orb";
import { Inspector, Knowledge, Operator, Requests, Transcript } from "./panels";
import { browserVoice, liveVoice, type Voice } from "./voice";
import { openAudio, readReply, speaker } from "./playback";

const pages = [
  ["Support studio", AudioLines],
  ["My requests", ClipboardList],
  ["Knowledge base", BookOpen],
  ["Operator desk", Headset],
] as const;
const actions = [
  ["Track an order", "Track my order", Package],
  ["Explore products", "Browse products", Sparkles],
  ["Warranty claim", "Warranty claim", ShieldCheck],
  ["Book a visit", "Book a visit", CalendarDays],
] as const;
const pagesDemo = !!process.env.NEXT_PUBLIC_PAGES_PATH;
const SAVE = pagesDemo
  ? "voiceflow.pages.sessions.v1"
  : "voiceflow.sessions.v1";
let creating: Promise<Account> | undefined;
async function createSession() {
  if (!creating)
    creating = api<Account>("threads", undefined, {})
      .then((d) => ({ ...d, title: "New conversation" }))
      .finally(() => {
        creating = undefined;
      });
  return creating;
}

export default function Home() {
  const [health, setHealth] = useState<Health>();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [data, setData] = useState<Conversation>();
  const [text, setText] = useState("");
  const [page, setPage] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [voice, setVoice] = useState("");
  const [partial, setPartial] = useState("");
  const [playing, setPlaying] = useState<number>();
  const replay = useRef<ReturnType<typeof speaker> | undefined>(undefined);
  const [menu, setMenu] = useState(false);
  const [inspect, setInspect] = useState(false);
  const [retry, setRetry] = useState(0);
  const [help, setHelp] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  const call = useRef<Voice | undefined>(undefined);
  const selected = accounts[0];
  const account = useRef<Account | undefined>(undefined);
  const pending = useRef(false);
  const generation = useRef(0);
  const lastMessage = data?.messages.at(-1);
  const inStudio = page === 0;
  const stopReplay = useCallback(() => {
    replay.current?.stop();
    replay.current = undefined;
    setPlaying(undefined);
  }, []);
  function play(entry: Entry) {
    stopReplay();
    if (playing === entry.id) return;
    setPlaying(entry.id);
    const audio = speaker(openAudio(), (reason) => {
      stopReplay();
      setError(reason);
    });
    replay.current = audio;
    audio.play(readReply(entry), stopReplay);
  }
  const stop = useCallback(() => {
    stopReplay();
    generation.current++;
    call.current?.stop();
    call.current = undefined;
    setVoice("");
    setPartial("");
  }, [stopReplay]);
  const choose = useCallback(
    async (list: Account[]) => {
      setBusy(true);
      stop();
      setMenu(false);
      setPage(0);
      setText("");
      setError("");
      try {
        const current = list[0];
        const next = await api<Conversation>(
          "threads/" + current.id,
          current.secret,
        );
        account.current = current;
        setAccounts(list);
        setData(next);
        localStorage.setItem(SAVE, JSON.stringify(list));
      } catch (e) {
        setError(errorText(e));
      } finally {
        setBusy(false);
      }
    },
    [stop],
  );
  useEffect(() => {
    const desktop = matchMedia("(min-width: 1170px)");
    const hideDetails = () => {
      if (!desktop.matches) setInspect(false);
    };
    desktop.addEventListener("change", hideDetails);
    return () => desktop.removeEventListener("change", hideDetails);
  }, []);
  useEffect(() => {
    let live = true;
    async function init() {
      try {
        const health = await api<Health>("health");
        if (!live) return;
        setHealth(health);
        setInspect(window.innerWidth >= 1170);
        let list: Account[] = [];
        try {
          list = JSON.parse(localStorage.getItem(SAVE) ?? "[]");
        } catch {
          localStorage.removeItem(SAVE);
        }
        if (!list.length) list = [await createSession()];
        if (live) await choose(list);
      } catch (e) {
        if (live) setError(errorText(e));
      }
    }
    void init();
    return () => {
      live = false;
      stop();
    };
  }, [retry, choose, stop]);
  useEffect(() => {
    if (!selected || busy) return;
    let live = true;
    const poll = async () => {
      if (document.hidden || pending.current) return;
      try {
        const next = await api<Conversation>(
          "threads/" + selected.id,
          selected.secret,
        );
        if (!live || pending.current) return;
        if (next.messages.at(-1)?.id !== lastMessage?.id) {
          setData(next);
          const ops = next.messages.filter(
            (m) => m.role === "operator" && m.id > (lastMessage?.id ?? 0),
          );
          if (ops.length)
            call.current?.speak?.(ops.map((m) => m.text).join(". "));
        }
      } catch (e) {
        if (live) setError(errorText(e));
      }
    };
    const id = setInterval(poll, voice ? 1100 : 3000);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [selected, lastMessage?.id, voice, busy]);
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [lastMessage?.id, page, busy]);
  async function newSession() {
    if (busy) return;
    setBusy(true);
    try {
      await choose([await createSession(), ...accounts]);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }
  function navigate(index: number) {
    setPage(index);
    setMenu(false);
    if (index) stop();
    if (innerWidth < 1170) setInspect(false);
  }
  async function send(input: string, channel: "chat" | "voice" = "chat") {
    const current = account.current;
    if (!current || !input.trim() || pending.current) return;
    stopReplay();
    const active = call.current;
    pending.current = true;
    setBusy(true);
    setError("");
    setText("");
    if (channel === "chat") navigate(0);
    try {
      const request = { text: input, channel, request_id: crypto.randomUUID() };
      const path = "threads/" + current.id + "/messages";
      const next = await api<Conversation>(path, current.secret, request).catch(
        (e) => {
          if (e instanceof TypeError || e.name === "TimeoutError")
            return api<Conversation>(path, current.secret, request);
          throw e;
        },
      );
      if (account.current?.id !== current.id) return;
      setData(next);
      const reply = next.messages.at(-1);
      if (
        channel === "chat" &&
        active === call.current &&
        reply?.role === "assistant"
      )
        active?.speak?.(readReply(reply));
      if (current.title === "New conversation") {
        const list = JSON.parse(
          localStorage.getItem(SAVE) ?? "[]",
        ) as Account[];
        const updated = list.map((a) =>
          a.id === current.id
            ? {
                ...a,
                title: next.messages[0]?.text.slice(0, 55) || "Voice call",
              }
            : a,
        );
        setAccounts(updated);
        localStorage.setItem(SAVE, JSON.stringify(updated));
      }
      return next;
    } catch (e) {
      setError(errorText(e));
      setText(input);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  async function startVoice() {
    if (!selected || !health || voice) return;
    stopReplay();
    const gen = ++generation.current;
    const status = (s: string) => {
      if (generation.current === gen) setVoice(s);
    };
    const fail = (s: string) => {
      if (generation.current === gen) {
        stop();
        setError(s);
      }
    };
    status("Connecting");
    setError("");
    try {
      const instance =
        health.voice === "livekit"
          ? await liveVoice(selected, status, fail)
          : browserVoice(
              (q) => send(q, "voice"),
              status,
              fail,
              setPartial,
              setError,
            );
      if (generation.current !== gen) instance.stop();
      else call.current = instance;
    } catch (e) {
      fail(errorText(e));
    }
  }
  if (!data || !health)
    return (
      <div className={pagesDemo ? "boot preview" : "boot"}>
        {pagesDemo ? (
          <>
            <AudioLines />
            <h1>
              VoiceFlow <em>AI</em>
            </h1>
            <p>
              Try customer support by voice or chat, then switch to the operator
              desk to review a request.
            </p>
          </>
        ) : (
          <>
            <AudioLines />
            <b>VoiceFlow AI</b>
          </>
        )}
        {error ? (
          <>
            <p role="alert">{error}</p>
            <button
              className="primary"
              onClick={() => {
                setError("");
                setRetry((n) => n + 1);
              }}
            >
              Retry
            </button>
            {health && (
              <button onClick={newSession}>Start a new session</button>
            )}
          </>
        ) : (
          <div role="status" className="loading">
            <progress aria-label="Opening support studio" />
            <p>
              {pagesDemo
                ? "Opening your support studio…"
                : "Connecting to your support desk…"}
            </p>
          </div>
        )}
      </div>
    );
  return (
    <div className="app">
      {menu && (
        <button
          className="shade"
          aria-label="Close navigation"
          onClick={() => setMenu(false)}
        />
      )}
      <aside className={"side" + (menu ? " open" : "")}>
        <div className="brand">
          <span>
            <AudioLines size={23} strokeWidth={2.4} />
          </span>
          VoiceFlow <em>AI</em>
        </div>
        <button className="new" disabled={busy} onClick={newSession}>
          <Plus />
          New session
        </button>
        <h3>Workspace</h3>
        <nav>
          {pages.map(([name, Icon], i) => (
            <button
              key={name}
              className={page === i ? "selected" : ""}
              onClick={() => navigate(i)}
            >
              <Icon />
              {name}
              {i === 1 && data.cases.length > 0 && (
                <small>{data.cases.length}</small>
              )}
            </button>
          ))}
        </nav>
        <h3>Recent sessions</h3>
        <div className="history">
          {accounts.map((a, i) => (
            <button
              className={i === 0 ? "current" : ""}
              disabled={busy}
              key={a.id}
              onClick={() =>
                choose([a, ...accounts.filter((b) => b.id !== a.id)])
              }
            >
              <MessageSquare />
              <span>{a.title}</span>
            </button>
          ))}
        </div>
        <button
          className="guide"
          onClick={() => {
            setHelp(true);
            setMenu(false);
          }}
        >
          <CircleHelp />
          Demo guide
        </button>
        <div className="profile">
          <span className="avatar">LA</span>
          <div>
            <b>LegendaryAkshat</b>
            <p>Workspace owner</p>
          </div>
        </div>
      </aside>
      <main>
        <header>
          <button
            className="icon menu"
            aria-label="Open navigation"
            onClick={() => setMenu(true)}
          >
            <Menu />
          </button>
          <span className="crumb">
            Workspace <ChevronRight size={14} />
          </span>
          <b>{pages[page][0]}</b>
          <div className="spacer" />
          <span className="demo">
            <i />
            Synthetic data
          </span>
          {inStudio && (
            <button
              className={"icon panel" + (inspect ? " on" : "")}
              title="Session details"
              aria-label="Session details"
              onClick={() => setInspect(!inspect)}
            >
              <PanelRight />
            </button>
          )}
        </header>
        {error && (
          <div className="warning" role="alert">
            {error}
            <button aria-label="Dismiss error" onClick={() => setError("")}>
              <X size={15} />
            </button>
          </div>
        )}
        <div className="body">
          {inStudio && (
            <div className="studio">
              {voice && (
                <div className="call">
                  <AudioLines size={18} />
                  <b role="status">{voice}</b>
                  {partial ? (
                    <em className="heard">{partial}</em>
                  ) : (
                    <span>
                      {health.voice === "livekit" ? "LiveKit" : "Browser voice"}
                    </span>
                  )}
                  {health.voice === "browser" &&
                    (voice === "Listening" ||
                      voice === "Starting microphone…") && (
                      <button
                        className="device"
                        title="Switch to on-device speech (42 MB on first use)"
                        onClick={() => call.current?.switchToDevice?.()}
                      >
                        Use device
                      </button>
                    )}
                  <button onClick={stop}>
                    <PhoneOff size={15} />
                    End call
                  </button>
                </div>
              )}
              {data.status !== "active" && (
                <div className="call human">
                  <Headset size={18} />
                  {data.status === "waiting"
                    ? "Waiting for a specialist"
                    : "Specialist connected"}
                  <button onClick={() => navigate(3)}>
                    Open desk
                    <ArrowRight size={13} />
                  </button>
                </div>
              )}
              <div className="scroll conversation">
                {data.messages.length === 0 ? (
                  <div className="welcome">
                    <Orb active={!!voice} />
                    <div className="online">
                      <i />
                      Nova is online
                    </div>
                    <h1>How can I help you?</h1>
                    <p>
                      {voice.startsWith("Listening") || voice === "Connected"
                        ? "Try saying “Track my order.”"
                        : voice && health.voice === "browser"
                          ? "Wait for Listening before you speak."
                          : "Start a voice call or send me a message below."}
                    </p>
                    {!voice && (
                      <button
                        className="primary"
                        disabled={busy}
                        onClick={startVoice}
                      >
                        <AudioLines />
                        Start voice call
                      </button>
                    )}
                    <div className="actions">
                      {actions.map(([title, q, Icon], i) => (
                        <button
                          key={title}
                          disabled={busy}
                          onClick={() => send(q)}
                        >
                          <span className={"square color" + i}>
                            <Icon />
                          </span>
                          {title}
                          <ArrowUp size={16} />
                        </button>
                      ))}
                    </div>
                    <button
                      className="specialist"
                      disabled={busy}
                      onClick={() => send("Talk to a human")}
                    >
                      <Headset size={16} />
                      Talk to a human <ChevronRight size={14} />
                    </button>
                  </div>
                ) : (
                  <div className="thread">
                    <Transcript
                      data={data}
                      play={voice ? undefined : play}
                      playing={playing}
                    />
                    {busy ? (
                      <div className="thinking">Nova is working…</div>
                    ) : (
                      lastMessage?.role === "assistant" &&
                      data.status === "active" && (
                        <div className="choices">
                          {lastMessage.details.options?.map((s) => (
                            <button key={s} onClick={() => send(s)}>
                              {s}
                            </button>
                          ))}
                        </div>
                      )
                    )}
                    <div ref={bottom} />
                  </div>
                )}
              </div>
              <footer>
                <form
                  className="composer"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void send(text);
                  }}
                >
                  <MessageCircle className="hint" size={19} />
                  <input
                    aria-label="Message"
                    placeholder={
                      data.status === "active"
                        ? "Message Nova…"
                        : "Message your specialist…"
                    }
                    value={text}
                    maxLength={1000}
                    onChange={(e) => setText(e.target.value)}
                  />
                  <button
                    type="button"
                    className="icon"
                    title={voice ? "End call" : "Start voice call"}
                    aria-label={voice ? "Stop voice" : "Use microphone"}
                    onClick={voice ? stop : startVoice}
                  >
                    {voice ? <PhoneOff /> : <Mic />}
                  </button>
                  <button
                    className="submit"
                    aria-label="Send message"
                    disabled={!text.trim() || busy}
                  >
                    <ArrowUp size={19} />
                  </button>
                </form>
                <p>Nova can make mistakes. Verify important details.</p>
              </footer>
            </div>
          )}
          {page === 1 && <Requests data={data} send={send} />}
          {page === 2 && <Knowledge send={send} />}
          {page === 3 && <Operator health={health} />}
          {inspect && inStudio && (
            <>
              <button
                aria-label="Dismiss details"
                className="shade detailShade"
                onClick={() => setInspect(false)}
              />
              <Inspector
                data={data}
                health={health}
                send={send}
                close={() => setInspect(false)}
              />
            </>
          )}
        </div>
      </main>
      {help && (
        <div className="modal" onClick={() => setHelp(false)}>
          <article
            role="dialog"
            aria-label="Demo guide"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              className="icon"
              aria-label="Close guide"
              onClick={() => setHelp(false)}
            >
              <X />
            </button>
            <h2>Try VoiceFlow AI</h2>
            {pagesDemo && (
              <p>
                This demo runs locally. The operator desk shows only this
                browser’s demo sessions. Clear this site’s data to reset them.
              </p>
            )}
            <p>
              Each new session creates an isolated synthetic customer. Reopen
              recent sessions in this browser. Avoid entering real personal
              details.
            </p>
            <ol>
              <li>Compare Arc Pro with Dot Air, then inspect the sources.</li>
              <li>
                Track #1042 or file a warranty claim on #1038. Order #1005 has
                expired coverage.
              </li>
              <li>
                Book a visit and confirm a time. Change it from My requests.
              </li>
              <li>
                Ask for a human. Use Operator desk to accept, reply, resolve or
                review a claim.
              </li>
            </ol>
            <p>
              {health.voice === "browser"
                ? "Allow microphone access and wait for Listening. Browser speech services may process audio remotely. If recognition stalls, the app switches to on-device English speech (42 MB on first use). Select Use device to switch sooner. Outside a call, use the speaker beside a reply to hear it."
                : "Voice streams through LiveKit, Deepgram and ElevenLabs."}
            </p>
            <button className="primary" onClick={() => setHelp(false)}>
              Got it
            </button>
          </article>
        </div>
      )}
    </div>
  );
}
