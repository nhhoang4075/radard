/**
 * HTTP side of the chatbot (docs/chatbot-api.md): thread list/open/delete, usage, and the fetch used by the stream
 * transport. The fetch is swappable so the `/_design/chat` preview can answer with fixtures, like the feed client.
 */
import { HttpError } from "../../lib/api.ts";
import type { ChatMessage, ThreadSummary, Usage } from "./types.ts";

/** Non-2xx answer of the chat API, with the parsed JSON body when there is one. */
export class ChatHttpError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
  ) {
    super(`HTTP ${status}`);
  }
}

type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

let chatFetch: Fetcher = (input, init) => fetch(input, init);
export const setChatFetch = (f: Fetcher) => {
  chatFetch = f;
};
export const resetChatFetch = () => {
  chatFetch = (input, init) => fetch(input, init);
};

async function readBody(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

/** Used as the `fetch` of DefaultChatTransport: a non-2xx answer becomes a typed error the page can explain. */
// Cast: Bun types add `fetch.preconnect`, which the transport never calls.
export const transportFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const res = await chatFetch(input, init);
  if (!res.ok) throw new ChatHttpError(res.status, await readBody(res));
  return res;
}) as typeof fetch;

async function getJson<T>(url: string): Promise<T> {
  const res = await chatFetch(url, { credentials: "same-origin" });
  if (!res.ok) throw new HttpError(res.status);
  return (await res.json()) as T;
}

export const chatApi = {
  threads: async () => (await getJson<{ threads: ThreadSummary[] }>("/api/chat/threads")).threads,
  thread: (id: string) =>
    getJson<{ id: string; title: string; messages: ChatMessage[] }>(
      `/api/chat/threads/${encodeURIComponent(id)}`,
    ),
  usage: () => getJson<Usage>("/api/chat/usage"),
  async remove(id: string) {
    const res = await chatFetch(`/api/chat/threads/${encodeURIComponent(id)}`, {
      method: "DELETE",
      credentials: "same-origin",
    });
    if (!res.ok) throw new HttpError(res.status);
  },
};

export type ChatErrorInfo =
  | { kind: "budget"; resetsAt: string | null; spentUsd: number | null; limitUsd: number | null }
  | { kind: "login" }
  | { kind: "busy" }
  | { kind: "owner" }
  | { kind: "generic" };

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Maps whatever `useChat` reported (or a query failed with) to one of the cases the page words differently. */
export function describeChatError(e: unknown): ChatErrorInfo {
  const status = e instanceof ChatHttpError || e instanceof HttpError ? e.status : 0;
  if (status === 401) return { kind: "login" };
  if (status === 403) return { kind: "owner" };
  if (status === 409 && e instanceof ChatHttpError) {
    const b = (e.body ?? {}) as Record<string, unknown>;
    if (b.error === "turn_in_progress") return { kind: "busy" };
  }
  if (status === 429 && e instanceof ChatHttpError) {
    const b = (e.body ?? {}) as Record<string, unknown>;
    if (b.error === "budget_exceeded") {
      return {
        kind: "budget",
        resetsAt: typeof b.resetsAt === "string" ? b.resetsAt : null,
        spentUsd: num(b.spentUsd),
        limitUsd: num(b.limitUsd),
      };
    }
  }
  return { kind: "generic" };
}
