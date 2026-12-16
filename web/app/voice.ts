import { api, type Account, type Conversation } from "./data";

interface Recognition {
  lang: string;
  interimResults: boolean;
  start(): void;
  abort(): void;
  onend: () => void;
  onerror: (evt: { error: string }) => void;
  onresult: (evt: { results: { 0: { 0: { transcript: string } } } }) => void;
}
type Recognizer = new () => Recognition;
type VoiceWindow = Window & {
  SpeechRecognition?: Recognizer;
  webkitSpeechRecognition?: Recognizer;
};
export type Voice = { stop: () => void; speak?: (text: string) => void };
export type Speak = (text: string) => Promise<Conversation | undefined>;

export function browserVoice(
  send: Speak,
  status: (s: string) => void,
  fail: (s: string) => void,
): Voice {
  const w = window as VoiceWindow;
  const Recognize = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  if (!Recognize || !window.speechSynthesis)
    throw new Error(
      "Browser speech is unavailable. Try Chrome with microphone access or use chat.",
    );
  const rec = new Recognize();
  rec.lang = "en-IN";
  rec.interimResults = false;
  let closed = false,
    busy = false,
    timer = 0;
  const stop = () => {
    closed = true;
    clearTimeout(timer);
    rec.abort();
    window.speechSynthesis.cancel();
  };
  const listen = () => {
    if (closed || busy) return;
    status("Listening");
    try {
      rec.start();
    } catch {
      stop();
      fail("Could not start your microphone. Check permissions and retry.");
    }
  };
  const resume = () => {
    busy = false;
    clearTimeout(timer);
    timer = window.setTimeout(listen, 300);
  };
  const speak = (text: string) => {
    if (closed) return;
    busy = true;
    rec.abort();
    status("Speaking");
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "en-IN";
    utterance.onend = resume;
    utterance.onerror = resume;
    window.speechSynthesis.speak(utterance);
  };
  rec.onend = () => {
    if (!busy && !closed) resume();
  };
  rec.onerror = (e) => {
    if (!closed && !["aborted", "no-speech"].includes(e.error)) {
      stop();
      fail(
        "Speech recognition failed (" +
          e.error +
          "). Check microphone permission and connectivity.",
      );
    }
  };
  rec.onresult = async (e) => {
    if (closed) return;
    busy = true;
    status("Thinking");
    const data = await send(e.results[0][0].transcript);
    if (closed) return;
    const entry = data?.messages.at(-1);
    if (entry?.role === "assistant") {
      const options = entry.details.options ?? [];
      speak(
        entry.text +
          (options[0]?.startsWith("#")
            ? " Say your order number. " +
              options.join(", ").replaceAll("#", "")
            : options[0]?.includes(" IST")
              ? " " +
                options.map((s, i) => "Option " + (i + 1) + ", " + s).join(". ")
              : ""),
      );
    } else resume();
  };
  listen();
  return { stop, speak };
}

export async function liveVoice(
  account: Account,
  status: (s: string) => void,
  fail: (s: string) => void,
): Promise<Voice> {
  const { Room, RoomEvent, Track } = await import("livekit-client");
  const { url, token } = await api<{ url: string; token: string }>(
    "threads/" + account.id + "/voice",
    account.secret,
    {},
  );
  const room = new Room();
  let closed = false;
  let timer = 0;
  const audio = new Set<HTMLMediaElement>();
  const stop = () => {
    closed = true;
    clearTimeout(timer);
    audio.forEach((el) => el.remove());
    audio.clear();
    void room.disconnect();
  };
  room.on(RoomEvent.TrackSubscribed, (track) => {
    if (track.kind === Track.Kind.Audio) {
      clearTimeout(timer);
      const el = track.attach();
      document.body.appendChild(el);
      audio.add(el);
      status("Connected");
    }
  });
  room.on(RoomEvent.TrackUnsubscribed, (track) =>
    track.detach().forEach((el) => {
      el.remove();
      audio.delete(el);
    }),
  );
  room.on(RoomEvent.Disconnected, () => {
    if (!closed) {
      stop();
      fail("Voice call disconnected.");
    }
  });
  try {
    await room.connect(url, token);
    if (!audio.size) {
      status("Joining room");
      timer = window.setTimeout(() => {
        stop();
        fail(
          "The voice worker did not connect. Please use chat or try again later.",
        );
      }, 25000);
    }
    await room.startAudio();
    await room.localParticipant.setMicrophoneEnabled(true);
  } catch (err) {
    stop();
    throw err;
  }
  return { stop };
}
