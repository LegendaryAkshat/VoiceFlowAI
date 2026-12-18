import { speechRoot } from "./playback";

interface Recognition {
  lang: string;
  interimResults: boolean;
  start(): void;
  abort(): void;
  onstart: () => void;
  onend: () => void;
  onerror: (event: { error: string }) => void;
  onresult: (event: {
    results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
  }) => void;
}
type Recognizer = new () => Recognition;
const permission =
  "Allow microphone access for this site in your browser and device settings, then start a new call. You can still type and play replies.";
const missing =
  "No working microphone found. Check your input device and close other apps using it.";
const unavailable =
  "Couldn’t load on-device speech. Check your connection and retry in a recent browser.";
const release = (stream?: MediaStream) =>
  stream?.getTracks().forEach((track) => track.stop());

export function microphone(
  context: AudioContext | undefined,
  status: (text: string) => void,
  partial: (text: string) => void,
  submit: (text: string) => void,
  fail: (text: string) => void,
) {
  const w = window as Window & {
    SpeechRecognition?: Recognizer;
    webkitSpeechRecognition?: Recognizer;
  };
  const Native = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  let local = !Native;
  let active: Recognition | undefined;
  let stream: MediaStream | undefined;
  let worker: Worker | undefined;
  let capture: AudioWorkletNode | undefined;
  let current: string | undefined;
  let wanted = false,
    closed = false,
    loading = false;
  let timeout = 0,
    loadTimeout = 0;

  function pause() {
    wanted = false;
    clearTimeout(timeout);
    partial("");
    const old = active;
    active = undefined;
    old?.abort();
    if (current) {
      capture?.port.postMessage(null);
      worker?.postMessage({ action: "remove", recognizerId: current });
      current = undefined;
    }
    stream?.getAudioTracks().forEach((t) => (t.enabled = false));
  }
  function stop() {
    closed = true;
    pause();
    clearTimeout(loadTimeout);
    capture?.disconnect();
    capture?.port.close();
    worker?.terminate();
    release(stream);
  }
  function deviceTurn() {
    if (!wanted || closed || current || !worker || !capture || !context) return;
    current = crypto.randomUUID();
    worker.postMessage({
      action: "create",
      recognizerId: current,
      sampleRate: context.sampleRate,
    });
    stream?.getAudioTracks().forEach((t) => (t.enabled = true));
    capture.port.postMessage(current);
    status("Listening on device");
  }
  async function startDevice() {
    if (!context?.audioWorklet || !navigator.mediaDevices?.getUserMedia) {
      fail(
        "Open this site directly over HTTPS in a browser with microphone and Web Audio support.",
      );
      return;
    }
    if (loading) {
      status(
        stream ? "Loading English speech (42 MB)…" : "Allow microphone access",
      );
      return;
    }
    if (capture) return deviceTurn();
    loading = true;
    status("Allow microphone access");
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (e) {
      if (!closed)
        fail(
          e instanceof DOMException &&
            ["NotAllowedError", "SecurityError"].includes(e.name)
            ? permission
            : missing,
        );
      return;
    }
    if (closed) return release(stream);
    stream.getAudioTracks().forEach((track) => {
      track.enabled = false;
      track.onended = () => {
        if (!closed) fail(missing);
      };
    });
    if (wanted) status("Loading English speech (42 MB)…");
    const failed = () => {
      if (!closed) fail(unavailable);
    };
    loadTimeout = window.setTimeout(failed, 90000);
    try {
      worker = new Worker(speechRoot + "vosk.worker.js", { type: "module" });
      worker.onerror = failed;
      const model = new Promise<void>((resolve) => {
        if (!worker) return;
        worker.onmessage = ({ data }) => {
          if (closed || !data) return;
          if (data.event === "error") return failed();
          if (data.event === "load") return data.result ? resolve() : failed();
          if (!current || data.recognizerId !== current) return;
          if (data.event === "partialresult") partial(data.result.partial);
          if (data.event === "result" && data.result.text.trim())
            submit(data.result.text);
        };
        worker.postMessage({
          action: "load",
          modelUrl: "english-0.15.tar.gz",
          wasmUrl: "vosk.wasm",
        });
      });
      await Promise.all([
        model,
        context.audioWorklet.addModule(speechRoot + "capture.js"),
        context.resume(),
      ]);
      if (closed) return;
      clearTimeout(loadTimeout);
      capture = new AudioWorkletNode(context, "voiceflow-capture");
      capture.onprocessorerror = failed;
      capture.port.onmessage = ({ data: { turn, data } }) => {
        if (turn === current)
          worker?.postMessage(
            {
              action: "audioChunk",
              recognizerId: turn,
              sampleRate: context.sampleRate,
              data,
            },
            [data.buffer],
          );
      };
      context
        .createMediaStreamSource(stream)
        .connect(capture)
        .connect(context.destination);
      loading = false;
      deviceTurn();
    } catch {
      failed();
    }
  }

  function switchToDevice() {
    if (closed || local) return;
    local = true;
    if (wanted) {
      pause();
      listen();
    }
  }
  function listen() {
    if (closed || wanted) return;
    wanted = true;
    if (local || !Native) {
      void startDevice();
      return;
    }
    status("Starting microphone…");
    try {
      const rec = (active = new Native());
      rec.lang = navigator.language.startsWith("en-")
        ? navigator.language
        : "en-US";
      rec.interimResults = true;
      const deadline = (ms: number) => {
        clearTimeout(timeout);
        timeout = window.setTimeout(switchToDevice, ms);
      };
      rec.onstart = () => {
        if (active !== rec) return;
        status("Listening");
        deadline(10000);
      };
      rec.onresult = ({ results }) => {
        if (active !== rec) return;
        const all = Array.from(results);
        const text = all
          .map((r) => r[0].transcript)
          .join(" ")
          .trim();
        if (!text) return;
        if (all.some((r) => r.isFinal === false)) {
          partial(text);
          deadline(6000);
        } else submit(text);
      };
      rec.onerror = ({ error }) => {
        if (active !== rec) return;
        if (error === "not-allowed") return fail(permission);
        if (error === "audio-capture") return fail(missing);
        switchToDevice();
      };
      rec.onend = () => {
        if (active === rec) switchToDevice();
      };
      deadline(12000);
      rec.start();
    } catch {
      switchToDevice();
    }
  }
  return {
    listen,
    pause,
    stop,
    switchToDevice,
    get local() {
      return local;
    },
  };
}
