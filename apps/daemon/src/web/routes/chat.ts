/**
 * Q&A chatbot API (docs/chatbot-api.md). Mounted AFTER `sessionMiddleware`; owners only in v1. `profileId` is taken only
 * from the session context.
 *
 *   POST   /api/chat             UI message stream (AI SDK 7) · 400 · 409 turn_in_progress · 429 budget_exceeded ·
 *                                503 llm_unavailable
 *   GET    /api/chat/threads     { threads: [{ id, title, updatedAt }] }, newest first
 *   GET    /api/chat/threads/:id { id, title, messages } · 404
 *   DELETE /api/chat/threads/:id 204 · 404
 *   GET    /api/chat/usage       { spentUsd, limitUsd, resetsAt }
 *
 * Only the LAST user message of the body is trusted, and only its text; the history comes from the database. The answer
 * text goes through the fail-closed sanitizer before it is sent or stored: the only citations that survive are events
 * found in the tool results of this turn.
 */
import type { ChatModel } from "@radard/adapters/ai-gateway";
import {
  AnswerSanitizer,
  type ChatCitation,
  type ChatMessage,
  chatSystemPrompt,
  checkCitations,
  citableEventIds,
  createLogger,
  type EmbeddingProvider,
  vnDay,
} from "@radard/core";
import type { Database } from "@radard/db";
import {
  convertToModelMessages,
  createUIMessageStream,
  createUIMessageStreamResponse,
  readUIMessageStream,
  toUIMessageStream,
  type UIMessageChunk,
} from "ai";
import { Hono } from "hono";
import { z } from "zod";
import {
  addMessage,
  addUsage,
  createThread,
  dailyUsage,
  deleteThread,
  findThread,
  listThreads,
  type StoredMessage,
  setAnswerParts,
  threadMessages,
} from "../../agent/threads.ts";
import { ChatToolError, createChatTools, loadEventCards, withReadOnly } from "../../agent/tools.ts";
import { ownerOnly } from "../middleware/owner-only.ts";
import type { SessionEnv } from "../middleware/session.ts";

const log = createLogger("web:chat");

const MAX_STEPS = 8;
const MAX_OUTPUT_TOKENS = 2000;
/** Stored messages given back to the model as history. */
const HISTORY_MESSAGES = 10;
const QUESTION_MAX = 4000;
const ANSWER_TIMEOUT_MS = 120_000;
const DEFAULT_BUDGET_USD = 0.3;
const GENERIC_ERROR = "Không tạo được câu trả lời, hãy gửi lại.";

export interface ChatConfig {
  /** Streaming model; absent or null: POST returns 503 (unless `fake`). */
  model?: ChatModel | null;
  /** Embeds search queries; absent: `search` ranks by keywords only. */
  embedder?: EmbeddingProvider | null;
  dailyBudgetUsd?: number;
  /** `CHAT_FAKE=1`: fixed stream, no model call, nothing stored. */
  fake?: boolean;
}

const bodySchema = z.object({
  id: z.string().max(100).optional(),
  messages: z
    .array(z.object({ role: z.string(), parts: z.array(z.unknown()) }))
    .min(1)
    .max(500),
});
const textPart = z.object({ type: z.literal("text"), text: z.string() });

/** The text of the last message when it is a user message with text; every other part of the body is ignored. */
function lastUserText(body: z.infer<typeof bodySchema>): string | null {
  const last = body.messages.at(-1);
  if (last?.role !== "user") return null;
  const text = last.parts
    .flatMap((p) => {
      const r = textPart.safeParse(p);
      return r.success ? [r.data.text] : [];
    })
    .join("\n")
    .trim();
  return text && text.length <= QUESTION_MAX ? text : null;
}

/** History for the model: finished tool calls and text only. */
function toHistory(stored: StoredMessage[]): ChatMessage[] {
  const recent = stored.slice(-HISTORY_MESSAGES);
  const firstUser = recent.findIndex((m) => m.role === "user");
  return recent.slice(Math.max(firstUser, 0)).map((m) => ({
    id: m.id,
    role: m.role,
    parts: (m.parts as ChatMessage["parts"]).filter((p) => {
      if (!p.type.startsWith("tool-")) return true;
      const state = (p as { state?: string }).state;
      return state === "output-available" || state === "output-error";
    }),
  }));
}

/**
 * Chunk types forwarded from the model stream. An allow list: anything else (files, sources, custom or reasoning parts
 * a provider might add, which could carry images or links) is dropped. Text is handled separately.
 */
const FORWARDED = new Set<UIMessageChunk["type"]>([
  "start-step",
  "finish-step",
  "tool-input-start",
  "tool-input-delta",
  "tool-input-available",
  "tool-input-error",
  "tool-output-available",
  "tool-output-error",
  "error",
]);

const safeUrl = (url: string) => (/^https?:\/\//i.test(url) ? url : "");

async function citationItems(db: Database, ids: number[]): Promise<ChatCitation[]> {
  const cards = await withReadOnly(db, (tx) => loadEventCards(tx, ids));
  return ids.flatMap((id) => {
    const c = cards.get(id);
    if (!c) return [];
    return [
      {
        eventId: c.eventId,
        title: c.title,
        source: c.source,
        date: c.date,
        nSources: c.nSources,
        url: safeUrl(c.url),
      },
    ];
  });
}

/** Builds the message the client ends up with from the chunks it was sent. */
async function messageOf(chunks: UIMessageChunk[]): Promise<ChatMessage["parts"]> {
  let parts: ChatMessage["parts"] = [];
  const stream = new ReadableStream<UIMessageChunk>({
    start(c) {
      for (const chunk of chunks) if (chunk.type !== "error") c.enqueue(chunk);
      c.close();
    },
  });
  for await (const m of readUIMessageStream({ stream })) parts = m.parts as ChatMessage["parts"];
  return parts;
}

/**
 * Relays model chunks to the client: text goes through the sanitizer, other chunks through the allow list. Keeps what
 * was sent (to store it) and the tool results (to check citations).
 */
function answerRelay(write: (chunk: UIMessageChunk) => void) {
  const sent: UIMessageChunk[] = [];
  const send = (chunk: UIMessageChunk) => {
    sent.push(chunk);
    write(chunk);
  };
  const toolResults: unknown[] = [];
  const citable = new Set<number>();
  const sanitizer = new AnswerSanitizer((id) => citable.has(id));
  let textId: string | null = null;
  let answer = "";
  const emitText = (id: string, delta: string) => {
    if (!delta) return;
    answer += delta;
    send({ type: "text-delta", id, delta });
  };
  const endText = () => {
    if (textId === null) return;
    emitText(textId, sanitizer.flush());
    send({ type: "text-end", id: textId });
    textId = null;
  };
  const relay = (chunk: UIMessageChunk) => {
    if (chunk.type === "text-start") {
      endText();
      textId = chunk.id;
      send(chunk);
    } else if (chunk.type === "text-delta") {
      emitText(chunk.id, sanitizer.push(chunk.delta));
    } else if (chunk.type === "text-end") {
      endText();
    } else if (FORWARDED.has(chunk.type)) {
      if (chunk.type === "tool-output-available") {
        toolResults.push(chunk.output);
        for (const id of citableEventIds([chunk.output])) citable.add(id);
      }
      send(chunk);
    }
  };
  /** After the answer: the sources of the citations that stayed, and a notice when any was removed. */
  const finish = async (db: Database, cutByBudget: boolean) => {
    endText();
    const check = checkCitations(answer, toolResults);
    const items = await citationItems(db, check.cited);
    if (items.length > 0) send({ type: "data-citations", data: { items } });
    const removed = sanitizer.removedCitations + check.removed;
    if (removed > 0) {
      send({
        type: "data-notice",
        data: {
          kind: "unverified",
          text: `Đã gỡ ${removed} trích dẫn không có trong kết quả tool; ý tương ứng chưa được kiểm chứng.`,
        },
      });
    }
    if (cutByBudget) {
      send({
        type: "data-notice",
        data: {
          kind: "budget_low",
          text: "Câu trả lời bị cắt vì đã chạm trần chi phí hôm nay.",
        },
      });
    }
  };
  return { sent, relay, endText, finish };
}

const errorText = (err: unknown) => (err instanceof ChatToolError ? err.message : GENERIC_ERROR);

interface AnswerInput {
  db: Database;
  model: ChatModel;
  embedder: EmbeddingProvider | null;
  now: () => Date;
  profileId: number;
  answerId: string;
  /** Sent as `data-thread` when the conversation is new. */
  newThread: { id: string; title: string } | null;
  messages: ChatMessage[];
  /** True once the day's spend has reached the cap; ends the tool loop. */
  overBudget: () => Promise<boolean>;
  /** Frees the profile's in-flight slot; called when the turn is over. */
  release: () => void;
}

/** The streamed answer: runs the tool loop, then stores the message parts the client received. */
async function answerResponse(a: AnswerInput): Promise<Response> {
  const tools = createChatTools({
    db: a.db,
    profileId: a.profileId,
    now: a.now,
    embedder: a.embedder,
  });
  const messages = await convertToModelMessages(a.messages);

  // `execute` keeps running if the client goes away, so the answer and its cost are still stored.
  const stream = createUIMessageStream<ChatMessage>({
    onError: errorText,
    execute: async ({ writer }) => {
      const write = (chunk: UIMessageChunk) =>
        writer.write(chunk as Parameters<typeof writer.write>[0]);
      const answer = answerRelay(write);
      // Set only when the cap ended a loop that still wanted another model call.
      let cutByBudget = false;
      try {
        write({ type: "start", messageId: a.answerId });
        if (a.newThread) write({ type: "data-thread", data: a.newThread });
        const result = a.model.stream({
          system: chatSystemPrompt({ today: vnDay(a.now()) }),
          messages,
          tools,
          maxSteps: MAX_STEPS,
          maxOutputTokens: MAX_OUTPUT_TOKENS,
          abortSignal: AbortSignal.timeout(ANSWER_TIMEOUT_MS),
          onCall: (u) => addUsage(a.db, { messageId: a.answerId, profileId: a.profileId, ...u }),
          shouldStop: async () => {
            const over = await a.overBudget();
            if (over) cutByBudget = true;
            return over;
          },
        });
        const chunks = toUIMessageStream({
          stream: result.stream,
          tools,
          sendStart: false,
          sendFinish: false,
          sendReasoning: false,
          sendSources: false,
          onError: errorText,
        }) as ReadableStream<UIMessageChunk>;
        for await (const chunk of chunks) answer.relay(chunk);
        await answer.finish(a.db, cutByBudget);
        write({ type: "finish" });
      } catch (err) {
        log.error("trả lời chat lỗi", { error: err instanceof Error ? err.name : "unknown" });
        answer.endText();
        throw err;
      } finally {
        try {
          await setAnswerParts(a.db, {
            messageId: a.answerId,
            profileId: a.profileId,
            parts: await messageOf(answer.sent),
          });
        } catch (err) {
          log.error("lưu câu trả lời lỗi", { error: err instanceof Error ? err.name : "unknown" });
        } finally {
          a.release();
        }
      }
    },
  });
  return createUIMessageStreamResponse({ stream });
}

/** The fixed stream of `CHAT_FAKE=1`: no model call and no database write. */
function fakeResponse(question: string): Response {
  const stream = createUIMessageStream<ChatMessage>({
    execute: async ({ writer }) => {
      const hit = {
        eventId: 1,
        title: "Tin thử nghiệm",
        date: "2026-12-01",
        sources: ["HN"],
        nSources: 1,
        score: 0.0164,
        snippet: "Dữ liệu giả để dựng giao diện.",
      };
      writer.write({ type: "start", messageId: crypto.randomUUID() });
      writer.write({
        type: "data-thread",
        data: { id: "00000000-0000-0000-0000-000000000001", title: question.slice(0, 80) },
      });
      writer.write({ type: "start-step" });
      writer.write({
        type: "tool-input-available",
        toolCallId: "fake-1",
        toolName: "search",
        input: { query: question.slice(0, 300), limit: 10 },
      });
      writer.write({
        type: "tool-output-available",
        toolCallId: "fake-1",
        output: { query: question.slice(0, 300), since: null, until: null, hits: [hit] },
      });
      writer.write({ type: "finish-step" });
      writer.write({ type: "start-step" });
      writer.write({ type: "text-start", id: "t1" });
      for (const delta of ["Đây là câu trả lời giả, ", "có một trích dẫn [E1]."]) {
        writer.write({ type: "text-delta", id: "t1", delta });
      }
      writer.write({ type: "text-end", id: "t1" });
      writer.write({ type: "finish-step" });
      writer.write({
        type: "data-citations",
        data: {
          items: [
            {
              eventId: 1,
              title: hit.title,
              source: "HN",
              date: hit.date,
              nSources: 1,
              url: "https://news.ycombinator.com/",
            },
          ],
        },
      });
      writer.write({ type: "finish", finishReason: "stop" });
    },
  });
  return createUIMessageStreamResponse({ stream });
}

/**
 * Stores the question (creating the thread when new) and an empty answer row. The answer row exists before the first
 * model call so each call's cost lands in the budget at once.
 */
async function startTurn(
  db: Database,
  o: {
    profileId: number;
    existing: { id: string; title: string } | null;
    question: string;
    now: Date;
  },
): Promise<Pick<AnswerInput, "answerId" | "newThread" | "messages">> {
  const { profileId, existing } = o;
  const thread =
    existing ?? (await createThread(db, { profileId, firstText: o.question, now: o.now }));
  const history = toHistory(existing ? await threadMessages(db, profileId, thread.id) : []);
  const userMessage: ChatMessage = {
    id: crypto.randomUUID(),
    role: "user",
    parts: [{ type: "text", text: o.question }],
  };
  const answerId = crypto.randomUUID();
  const base = { threadId: thread.id, profileId, now: o.now };
  await addMessage(db, { ...base, id: userMessage.id, role: "user", parts: userMessage.parts });
  await addMessage(db, { ...base, id: answerId, role: "assistant", parts: [] });
  return {
    answerId,
    newThread: existing ? null : thread,
    messages: [...history, userMessage],
  };
}

export function chatRoute(deps: ChatConfig & { db: Database; now?: () => Date }) {
  const now = deps.now ?? (() => new Date());
  const limitUsd = deps.dailyBudgetUsd ?? DEFAULT_BUDGET_USD;
  const usageOf = (profileId: number) => dailyUsage(deps.db, { profileId, limitUsd, now: now() });

  /**
   * Profiles with a chat turn running: one at a time, so parallel POSTs cannot all pass the budget check before any
   * cost is recorded. In memory only, which ASSUMES the web role is a single process. A client that disconnects does
   * not stop the turn (it keeps spending), so the slot is freed when the turn ends (at most ANSWER_TIMEOUT_MS later).
   */
  const inFlight = new Set<number>();

  /** Budget check and answer for a turn that holds the slot. */
  async function runTurn(o: {
    profileId: number;
    threadId: string | null;
    question: string;
    release: () => void;
  }): Promise<Response> {
    const { profileId, threadId } = o;
    const existing = threadId ? await findThread(deps.db, profileId, threadId) : null;
    if (threadId && !existing) return Response.json({ error: "not_found" }, { status: 404 });

    const usage = await usageOf(profileId);
    if (usage.spentUsd >= usage.limitUsd) {
      return Response.json({ error: "budget_exceeded", ...usage }, { status: 429 });
    }
    const model = deps.model;
    if (!model) return Response.json({ error: "llm_unavailable" }, { status: 503 });

    const turn = await startTurn(deps.db, {
      profileId,
      existing,
      question: o.question,
      now: now(),
    });
    return answerResponse({
      db: deps.db,
      model,
      embedder: deps.embedder ?? null,
      now,
      profileId,
      overBudget: async () => (await usageOf(profileId)).spentUsd >= limitUsd,
      release: o.release,
      ...turn,
    });
  }

  return new Hono<SessionEnv>()
    .use("*", ownerOnly())
    .get("/usage", async (c) => c.json(await usageOf(c.get("profileId"))))
    .get("/threads", async (c) =>
      c.json({ threads: await listThreads(deps.db, c.get("profileId")) }),
    )
    .get("/threads/:id", async (c) => {
      const profileId = c.get("profileId");
      const thread = await findThread(deps.db, profileId, c.req.param("id"));
      if (!thread) return c.json({ error: "not_found" }, 404);
      const messages = await threadMessages(deps.db, profileId, thread.id);
      return c.json({ id: thread.id, title: thread.title, messages });
    })
    .delete("/threads/:id", async (c) => {
      const ok = await deleteThread(deps.db, {
        profileId: c.get("profileId"),
        id: c.req.param("id"),
        now: now(),
      });
      return ok ? c.body(null, 204) : c.json({ error: "not_found" }, 404);
    })
    .post("/", async (c) => {
      const parsed = bodySchema.safeParse(await c.req.json().catch(() => null));
      const question = parsed.success ? lastUserText(parsed.data) : null;
      if (!parsed.success || question === null) return c.json({ error: "bad_request" }, 400);
      if (deps.fake) return fakeResponse(question);

      const profileId = c.get("profileId");
      // Taken before the budget check; freed here on every early exit or error, otherwise by the finished stream.
      if (inFlight.has(profileId)) return c.json({ error: "turn_in_progress" }, 409);
      inFlight.add(profileId);
      const release = () => {
        inFlight.delete(profileId);
      };
      let streaming = false;
      try {
        // An empty id means a new conversation, the same as no id.
        const res = await runTurn({
          profileId,
          threadId: parsed.data.id || null,
          question,
          release,
        });
        streaming = res.ok;
        return res;
      } finally {
        if (!streaming) release();
      }
    });
}
