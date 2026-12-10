/**
 * Fake chat backend for the dev preview `/_design/chat` (no sign-in, no model). It answers the routes of
 * docs/chatbot-api.md and streams a UI message stream, so the page can be built and tried before the real backend.
 * Trigger words in the question: "ngân sách" = 429 budget_exceeded, "lỗi" = error in the middle of the stream.
 */
import type { ChatMessage, Citation, ThreadSummary } from "./types.ts";

const NOW = Date.now();
const iso = (msAgo: number) => new Date(NOW - msAgo).toISOString();

const CITES: Citation[] = [
  {
    eventId: 1101,
    title: "Meta mở trọng số Muse Spark Open, model 816B tham số",
    source: "Hacker News",
    date: iso(3_600_000),
    nSources: 3,
    url: "https://example.com/e1101",
  },
  {
    eventId: 1102,
    title: "Nemotron 3.5 Bolt 74B-A9B chạy agent cục bộ trong 24GB",
    source: "GitHub",
    date: iso(7_200_000),
    nSources: 1,
    url: "https://example.com/e1102",
  },
];

const ANSWER =
  "Khoảng **03/12–10/12**, có 2 tin đáng chú ý:\n\n1. Meta mở trọng số một model lớn, kèm báo cáo huấn luyện [E1101]\n2. NVIDIA phát hành model chuyên gia thưa chạy được trên một GPU 24GB [E1102]\n\nÝ 2 là suy luận từ tiêu đề, bài gốc không nêu chi tiết.";

const history: ChatMessage[] = [
  {
    id: "u1",
    role: "user",
    parts: [{ type: "text", text: "Tuần này có gì mới về chạy LLM cục bộ?" }],
  },
  {
    id: "a1",
    role: "assistant",
    parts: [
      {
        type: "tool-search",
        toolCallId: "c1",
        state: "output-available",
        input: { query: "local LLM", from: "2026-12-03", to: "2026-12-10" },
        output: { hits: [{ eventId: 1101 }, { eventId: 1102 }] },
      },
      { type: "text", text: ANSWER },
      { type: "data-citations", data: { items: CITES } },
    ],
  },
];

let threads: ThreadSummary[] = [
  { id: "th-1", title: "Tuần này: LLM cục bộ", updatedAt: iso(3_600_000) },
  { id: "th-2", title: "So sánh vLLM và llama.cpp", updatedAt: iso(86_400_000) },
  { id: "th-3", title: "Tin tôi đã thích", updatedAt: iso(172_800_000) },
];
let counter = 0;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const sse = (chunks: unknown[], gap = 140) => {
  const enc = new TextEncoder();
  return new Response(
    new ReadableStream({
      async start(c) {
        for (const ch of chunks) {
          await wait(gap);
          c.enqueue(enc.encode(`data: ${JSON.stringify(ch)}\n\n`));
        }
        c.enqueue(enc.encode("data: [DONE]\n\n"));
        c.close();
      },
    }),
    {
      headers: {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
        "x-vercel-ai-ui-message-stream": "v1",
      },
    },
  );
};

function answerChunks(threadId: string | null, mode: "ok" | "error") {
  const words = ANSWER.match(/\S+\s*/g) ?? [];
  const fresh = threadId === null;
  const id = fresh ? `th-new-${++counter}` : threadId;
  if (fresh)
    threads = [{ id, title: "Trò chuyện mới", updatedAt: new Date().toISOString() }, ...threads];
  return [
    { type: "start" },
    ...(fresh ? [{ type: "data-thread", data: { id, title: "Trò chuyện mới" } }] : []),
    { type: "start-step" },
    { type: "tool-input-start", toolCallId: "c9", toolName: "search" },
    {
      type: "tool-input-available",
      toolCallId: "c9",
      toolName: "search",
      input: { query: "local LLM" },
    },
    {
      type: "tool-output-available",
      toolCallId: "c9",
      output: { hits: [{ eventId: 1101 }, { eventId: 1102 }] },
    },
    { type: "finish-step" },
    ...(mode === "error"
      ? [{ type: "error", errorText: "stream interrupted" }]
      : [
          { type: "start-step" },
          { type: "text-start", id: "t1" },
          ...words.map((delta) => ({ type: "text-delta", id: "t1", delta })),
          { type: "text-end", id: "t1" },
          { type: "finish-step" },
          { type: "data-citations", data: { items: CITES } },
          {
            type: "data-notice",
            data: { kind: "unverified", text: "Một trích dẫn không kiểm chứng được đã bị gỡ." },
          },
          { type: "finish" },
        ]),
  ];
}

export async function fixtureFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const url = new URL(
    typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
    "http://x",
  );
  const path = url.pathname;
  const method = (init?.method ?? "GET").toUpperCase();
  await wait(120);
  if (path === "/api/chat/usage") {
    return json({
      spentUsd: 0.12,
      limitUsd: 0.3,
      resetsAt: new Date(NOW + 5 * 3_600_000 + 12 * 60_000).toISOString(),
    });
  }
  if (path === "/api/chat/threads") return json({ threads });
  const m = /^\/api\/chat\/threads\/([^/]+)$/.exec(path);
  if (m?.[1] && method === "DELETE") {
    threads = threads.filter((t) => t.id !== m[1]);
    return new Response(null, { status: 204 });
  }
  if (m?.[1]) {
    const t = threads.find((x) => x.id === m[1]);
    if (!t) return json({ error: "not_found" }, 404);
    return json({ id: t.id, title: t.title, messages: t.id === "th-1" ? history : [] });
  }
  if (path === "/api/chat" && method === "POST") {
    const body = JSON.parse(String(init?.body ?? "{}")) as {
      id?: string;
      messages?: ChatMessage[];
    };
    const last = body.messages?.at(-1);
    const text = (last?.parts ?? []).map((p) => (p.type === "text" ? p.text : "")).join("");
    if (/ngân sách/i.test(text)) {
      return json(
        {
          error: "budget_exceeded",
          spentUsd: 0.3,
          limitUsd: 0.3,
          resetsAt: new Date(NOW + 5 * 3_600_000 + 12 * 60_000).toISOString(),
        },
        429,
      );
    }
    return sse(answerChunks(body.id ?? null, /lỗi/i.test(text) ? "error" : "ok"));
  }
  return json({ error: "not_found" }, 404);
}
