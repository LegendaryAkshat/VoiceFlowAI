declare global {
  interface Window {
    voiceFlowWorker?: Worker;
  }
}
type ResponseMessage = {
  id: string;
  result?: unknown;
  error?: string;
  fatal?: boolean;
};
type Pending = {
  resolve: (result: unknown) => void;
  reject: (error: Error) => void;
  timer: number;
};
const pending = new Map<string, Pending>();
let worker: Worker | undefined;

function reset() {
  worker?.terminate();
  worker = undefined;
  for (const request of pending.values()) {
    window.clearTimeout(request.timer);
    request.reject(
      new Error(
        "Couldn’t load the demo. Check your connection and allow browser storage, then retry.",
      ),
    );
  }
  pending.clear();
}

export function browserRequest<T>(
  path: string,
  secret?: string,
  body?: object,
): Promise<T> {
  if (!worker) {
    const python =
      new URLSearchParams(window.location.search).get("engine") === "python";
    const url =
      process.env.NEXT_PUBLIC_PAGES_PATH +
      "/runtime/" +
      (python ? "worker.js" : "quick.js");
    worker =
      window.voiceFlowWorker ??
      new Worker(url, {
        name: python ? "VoiceFlow Python" : "VoiceFlow SQLite",
      });
    delete window.voiceFlowWorker;
    worker.onerror = reset;
    worker.onmessage = ({ data }: MessageEvent<ResponseMessage>) => {
      if (data.fatal) {
        reset();
        return;
      }
      const request = pending.get(data.id);
      if (!request) return;
      pending.delete(data.id);
      window.clearTimeout(request.timer);
      if (data.error) request.reject(new Error(data.error));
      else request.resolve(data.result);
    };
  }
  const id = crypto.randomUUID();
  return new Promise<T>((resolve, reject) => {
    pending.set(id, {
      resolve: (r) => resolve(r as T),
      reject,
      timer: window.setTimeout(reset, 90000),
    });
    worker!.postMessage({ id, payload: { path, secret, body } });
  });
}
