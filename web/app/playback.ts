import type { Entry } from "./data";

export const speechRoot =
  (process.env.NEXT_PUBLIC_PAGES_PATH ?? "") + "/speech/";

export function readReply(entry: Entry) {
  const options = entry.details.options ?? [];
  const choices = options[0]?.startsWith("#")
    ? " Say your order number. " + options.join(", ")
    : options[0]?.includes(" IST")
      ? " " + options.map((s, i) => "Option " + (i + 1) + ", " + s).join(". ")
      : "";
  return (entry.text + choices).replace(/#(\d{4})\b/g, (_, n: string) =>
    n.split("").join(" "),
  );
}

// Unlock Web Audio during the click, even if the first reply arrives much later.
export function openAudio() {
  if (!window.AudioContext) return;
  try {
    const context = new AudioContext();
    void context.resume().catch(() => {});
    return context;
  } catch {
    return;
  }
}

export const playbackError =
  "Couldn’t play audio. Allow sound for this site, then use Play reply to try again.";

export function speaker(
  context: AudioContext | undefined,
  fail: (reason: string) => void,
) {
  const synth = window.speechSynthesis;
  const voices = () =>
    synth?.getVoices?.().filter((v) => /^en\b/i.test(v.lang)) ?? [];
  voices(); // Trigger asynchronous enumeration before the first reply.
  let timer = 0;
  let utterance: SpeechSynthesisUtterance | undefined;
  let worker: Worker | undefined;
  let source: AudioBufferSourceNode | undefined;
  let generation = 0;
  let localOnly = false;

  const stop = () => {
    generation++;
    clearTimeout(timer);
    if (utterance) {
      utterance.onend = utterance.onerror = utterance.onstart = null;
      utterance = undefined;
      synth.cancel();
    }
    worker?.terminate();
    worker = undefined;
    if (source) {
      source.onended = null;
      source.stop();
      source.disconnect();
      source = undefined;
    }
  };

  const play = (text: string, done: () => void, device = false) => {
    stop();
    const current = generation;
    const failed = () => {
      if (generation !== current) return;
      stop();
      fail(playbackError);
    };
    const local = () => {
      if (current !== generation) return;
      clearTimeout(timer);
      localOnly = true;
      if (utterance) {
        utterance.onend = utterance.onerror = utterance.onstart = null;
        utterance = undefined;
        synth.cancel();
      }
      if (!context) return failed();
      try {
        timer = window.setTimeout(failed, 30000);
        worker = new Worker(speechRoot + "pico.js", { type: "module" });
        worker.onerror = failed;
        worker.onmessage = async ({ data: pcm }: { data: Float32Array }) => {
          if (current !== generation) return;
          worker?.terminate();
          worker = undefined;
          if (!pcm?.length) return failed();
          try {
            await context.resume();
            if (current !== generation) return;
            const buffer = context.createBuffer(1, pcm.length, 16000);
            buffer.getChannelData(0).set(pcm);
            source = context.createBufferSource();
            source.buffer = buffer;
            source.connect(context.destination);
            source.onended = () => {
              if (current !== generation) return;
              clearTimeout(timer);
              source?.disconnect();
              source = undefined;
              done();
            };
            source.start();
            clearTimeout(timer);
            timer = window.setTimeout(failed, buffer.duration * 1000 + 3000);
          } catch {
            failed();
          }
        };
        worker.postMessage(text);
      } catch {
        failed();
      }
    };

    if (device || localOnly || !synth || !window.SpeechSynthesisUtterance)
      return local();
    // Short sentences avoid Chromium stopping halfway through a long response.
    const parts = text.match(/.{1,155}(?:\s+|$)|\S+/g) ?? [text];
    const next = () => {
      if (current !== generation) return;
      const part = parts.shift();
      if (!part) return done();
      const u = new SpeechSynthesisUtterance(part);
      utterance = u;
      const installed = voices();
      const voice =
        installed.find(
          (v) => v.localService && v.lang === navigator.language,
        ) ??
        installed.find((v) => v.localService) ??
        installed[0];
      if (voice) u.voice = voice;
      u.lang = voice?.lang ?? "en-US";
      const fallback = () => {
        if (utterance === u) local();
      };
      const requestedAt = performance.now();
      timer = window.setTimeout(fallback, 3000);
      u.onstart = () => {
        if (utterance !== u) return;
        clearTimeout(timer);
        timer = window.setTimeout(fallback, 22000);
      };
      u.onerror = fallback;
      u.onend = (event) => {
        if (utterance !== u) return;
        // Some installed speech engines report an immediate end with no audio.
        if (
          part.trim().length > 3 &&
          !event.elapsedTime &&
          performance.now() - requestedAt < 120
        )
          return fallback();
        clearTimeout(timer);
        utterance = undefined;
        next();
      };
      try {
        if (synth.paused) synth.resume();
        synth.speak(u);
      } catch {
        fallback();
      }
    };
    next();
  };
  return {
    play,
    stop: () => {
      stop();
      void context?.close().catch(() => {});
    },
  };
}
