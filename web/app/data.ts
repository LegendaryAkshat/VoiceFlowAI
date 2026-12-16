export type Health = {
  runtime?: "browser";
  status: string;
  voice: "livekit" | "browser";
  demo_access: boolean;
  storage: string;
  classifier: string;
};
export type Account = { id: string; secret: string; title: string };
export type Case = {
  id: string;
  thread_id: string;
  kind: "handoff" | "warranty" | "appointment";
  status: string;
  subject: string;
  created: string;
  note: string;
};
export type Entry = {
  id: number;
  role: "assistant" | "customer" | "operator";
  text: string;
  created: string;
  channel: "chat" | "voice";
  details: {
    options?: string[];
    sources?: string[];
    intent?: string;
    latency_ms?: number;
    node?: string;
  };
};
export type Conversation = {
  id: string;
  status: "active" | "waiting" | "human";
  created: string;
  messages: Entry[];
  cases: Case[];
  orders: {
    number: string;
    product: string;
    status: string;
    detail: string;
    warranty_until: string | null;
  }[];
  events: {
    id: number;
    created: string;
    actor: string;
    action: string;
    data: Record<string, string | number>;
  }[];
};
export type Desk = { cases: Case[]; stats: Record<string, number> };
export type Article = { slug: string; title: string; body: string };

export async function api<T>(
  path: string,
  secret?: string,
  body?: object,
  signal?: AbortSignal,
): Promise<T> {
  if (process.env.NEXT_PUBLIC_PAGES_PATH) {
    const { browserRequest } = await import("./browser-desk");
    return browserRequest<T>(path, secret, body);
  }
  const result = await fetch("/api/" + path, {
    method: body ? "POST" : "GET",
    cache: "no-store",
    signal: signal ?? AbortSignal.timeout(18000),
    headers: {
      ...(secret ? { Authorization: "Bearer " + secret } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!result.ok) {
    const detail = await result.json().catch(() => ({}));
    throw new Error(
      typeof detail.detail === "string"
        ? detail.detail
        : "Support service is unavailable. Please retry.",
    );
  }
  return result.json();
}
export function time(iso: string) {
  return new Date(iso).toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
  });
}
export function errorText(err: unknown) {
  return err instanceof Error
    ? err.message
    : "Something went wrong. Please try again.";
}
export function label(value: string) {
  return value.replaceAll(".", " ").replaceAll("_", " ");
}
