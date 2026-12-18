import { api, type Account, type Conversation } from "./data";
import { microphone } from "./listener";
import { openAudio, speaker, readReply } from "./playback";

export type Voice = {
  stop: () => void;
  speak?: (text: string) => void;
  switchToDevice?: () => void;
};
export type Speak = (text: string) => Promise<Conversation | undefined>;

// Normalize homophones only in four-digit sequences, never in free-form chat.
function spokenNumbers(text: string) {
  const digits: Record<string, string> = {
    zero: "0",
    oh: "0",
    one: "1",
    won: "1",
    two: "2",
    to: "2",
    too: "2",
    three: "3",
    four: "4",
    for: "4",
    five: "5",
    six: "6",
    seven: "7",
    eight: "8",
    ate: "8",
    nine: "9",
  };
  return text.replace(
    /\b(?:one|two|three|four|five|six|seven|eight|nine|won)(?:\s+(?:zero|oh|one|won|two|to|too|three|four|for|five|six|seven|eight|ate|nine)){3}\b/gi,
    (match) =>
      match
        .toLowerCase()
        .split(/\s+/)
        .map((s) => digits[s])
        .join(""),
  );
}

export function browserVoice(
  send: Speak,
  status: (s: string) => void,
  fail: (s: string) => void,
  partial: (s: string) => void,
  warn: (s: string) => void,
): Voice {
  const context = openAudio();
  const output = speaker(context, (message) => {
    warn(message);
    resume();
  });
  const input = microphone(context, status, partial, submit, fail);
  let closed = false,
    timer = 0;
  function resume() {
    if (!closed) timer = window.setTimeout(input.listen, 250);
  }
  function speak(text: string) {
    if (closed) return;
    clearTimeout(timer);
    input.pause();
    status("Speaking");
    output.play(text, resume, input.local);
  }
  async function submit(text: string) {
    input.pause();
    status("Thinking");
    const data = await send(spokenNumbers(text));
    if (closed) return;
    const entry = data?.messages.at(-1);
    if (entry?.role === "assistant") speak(readReply(entry));
    else resume();
  }
  function stop() {
    closed = true;
    clearTimeout(timer);
    input.stop();
    output.stop();
  }
  speak("Hi, I’m Nova. How can I help you?");
  return { stop, speak, switchToDevice: input.switchToDevice };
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
