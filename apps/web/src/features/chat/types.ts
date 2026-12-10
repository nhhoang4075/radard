/**
 * Message shapes of the chatbot API (docs/chatbot-api.md).
 * TODO(chatbot-api): replace with `ChatMessage` / `ChatTools` from packages/core once the backend exports them.
 * Until then they are declared locally, following the part table of the contract.
 */
import type { UIMessage } from "ai";

export const TOOL_NAMES = [
  "search",
  "get_event",
  "timeline",
  "trend",
  "read_source",
  "get_feed",
] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

export type Citation = {
  eventId: number;
  title: string;
  source: string;
  date: string; // ISO
  nSources: number;
  url: string;
};

export type ChatDataParts = {
  thread: { id: string; title: string };
  citations: { items: Citation[] };
  notice: { kind: "unverified" | "budget_low"; text: string };
};

export type ChatToolSet = Record<ToolName, { input: unknown; output: unknown }>;

export type ChatMessage = UIMessage<unknown, ChatDataParts, ChatToolSet>;

export type ThreadSummary = { id: string; title: string; updatedAt: string };
export type Usage = { spentUsd: number; limitUsd: number; resetsAt: string };
