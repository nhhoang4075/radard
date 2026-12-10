/** Pure helpers over the parts of an assistant message (tool calls, citations). No React here, so they are unit-tested. */
import type { Citation } from "./types.ts";

export type ToolStatus = "running" | "done" | "error";

/** Structural view of a `tool-<name>` part (AI SDK `ToolUIPart`), enough for the chip. */
export type ToolPartView = {
  type: string;
  toolCallId: string;
  state: string;
  input?: unknown;
  output?: unknown;
  errorText?: string;
};

export const isToolPart = (p: { type: string }): p is ToolPartView => p.type.startsWith("tool-");

export const toolName = (p: ToolPartView): string => p.type.slice("tool-".length);

/** input-streaming / input-available = being called; output-available = done; anything else (output-error, denied) = failed. */
export function toolStatus(state: string): ToolStatus {
  if (state === "output-available") return "done";
  if (state === "input-streaming" || state === "input-available") return "running";
  return "error";
}

const MAX_SUMMARY = 48;

/** Short text next to the chip name: the query, the event id, or the first scalar argument. */
export function summarizeInput(input: unknown): string {
  if (input === null || typeof input !== "object") return "";
  const o = input as Record<string, unknown>;
  const first = Object.values(o).find((v) => typeof v === "string" || typeof v === "number");
  const text =
    typeof o.query === "string" && o.query
      ? o.query
      : typeof o.q === "string" && o.q
        ? o.q
        : typeof o.eventId === "number"
          ? `E${o.eventId}`
          : first === undefined
            ? ""
            : String(first);
  return text.length > MAX_SUMMARY ? `${text.slice(0, MAX_SUMMARY - 1)}…` : text;
}

const MAX_JSON = 4000;

/** Pretty JSON for the expanded chip, cut at 4000 characters so a huge tool result cannot freeze the page. */
export function stringifyForChip(v: unknown): { text: string; cut: boolean } {
  let text: string;
  try {
    text = JSON.stringify(v, null, 2) ?? "";
  } catch {
    text = String(v);
  }
  return text.length > MAX_JSON
    ? { text: text.slice(0, MAX_JSON), cut: true }
    : { text, cut: false };
}

/** Citations of the newest message that carries a `data-citations` part (what the right column shows). */
export function latestCitations(
  messages: readonly { parts: readonly { type: string; data?: unknown }[] }[],
): Citation[] {
  for (let i = messages.length - 1; i >= 0; i--) {
    for (const p of messages[i]?.parts ?? []) {
      if (p.type === "data-citations") {
        const items = (p.data as { items?: Citation[] } | undefined)?.items;
        if (Array.isArray(items)) return items;
      }
    }
  }
  return [];
}
