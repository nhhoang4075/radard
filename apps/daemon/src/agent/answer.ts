/**
 * The agent path of one chat answer, shared by `POST /api/chat` (web/routes/chat.ts) and `agent eval`: system prompt,
 * tools, step limit, sanitizer and citation check. The callers own budget, storage and transport.
 */
import type { ChatCallUsage, ChatModel } from "@radard/adapters/ai-gateway";
import {
  AnswerSanitizer,
  type ChatCitation,
  type ChatMessage,
  chatSystemPrompt,
  checkCitations,
  citableEventIds,
  type EmbeddingProvider,
  vnDay,
} from "@radard/core";
import type { Database } from "@radard/db";
import { convertToModelMessages, toUIMessageStream, type UIMessageChunk } from "ai";
import { ChatToolError, createChatTools, loadEventCards, withReadOnly } from "./tools.ts";

export const MAX_STEPS = 8;
export const MAX_OUTPUT_TOKENS = 2000;
export const ANSWER_TIMEOUT_MS = 120_000;
const GENERIC_ERROR = "Không tạo được câu trả lời, hãy gửi lại.";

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

/**
 * Relays model chunks to the client: text goes through the sanitizer, other chunks through the allow list. Keeps what
 * was sent (to store it) and the tool results (to check citations).
 */
export function answerRelay(write: (chunk: UIMessageChunk) => void) {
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
    return { removed };
  };
  return { sent, relay, endText, finish };
}

export const errorText = (err: unknown) =>
  err instanceof ChatToolError ? err.message : GENERIC_ERROR;

export interface AnswerContext {
  db: Database;
  embedder: EmbeddingProvider | null;
  now: () => Date;
  profileId: number;
  messages: ChatMessage[];
}

/**
 * Binds the tools and converts the history (this may throw before anything is streamed). The returned function runs the
 * tool loop and feeds every chunk to `relay`; the caller then calls the relay's `finish`.
 */
export async function prepareAnswer(a: AnswerContext) {
  const tools = createChatTools({
    db: a.db,
    profileId: a.profileId,
    now: a.now,
    embedder: a.embedder,
  });
  const messages = await convertToModelMessages(a.messages);
  return async (o: {
    model: ChatModel;
    relay: (chunk: UIMessageChunk) => void;
    onCall: (usage: ChatCallUsage) => Promise<void> | void;
    shouldStop: () => Promise<boolean>;
  }): Promise<void> => {
    const result = o.model.stream({
      system: chatSystemPrompt({ today: vnDay(a.now()) }),
      messages,
      tools,
      maxSteps: MAX_STEPS,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      abortSignal: AbortSignal.timeout(ANSWER_TIMEOUT_MS),
      onCall: o.onCall,
      shouldStop: o.shouldStop,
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
    for await (const chunk of chunks) o.relay(chunk);
  };
}
