import { describe, expect, test } from "bun:test";
import { ChatHttpError, describeChatError } from "../src/features/chat/chat-client.ts";
import {
  latestCitations,
  stringifyForChip,
  summarizeInput,
  toolStatus,
} from "../src/features/chat/chat-parts.ts";
import { formatUsd, minutesUntil, splitMinutes } from "../src/lib/chat-format.ts";

describe("toolStatus", () => {
  test("maps every AI SDK tool state to running / done / error", () => {
    expect(toolStatus("input-streaming")).toBe("running");
    expect(toolStatus("input-available")).toBe("running");
    expect(toolStatus("output-available")).toBe("done");
    expect(toolStatus("output-error")).toBe("error");
    expect(toolStatus("output-denied")).toBe("error");
  });
});

describe("summarizeInput", () => {
  test("prefers the query, then the event id, then the first scalar", () => {
    expect(summarizeInput({ query: "local LLM", from: "2026-12-03" })).toBe("local LLM");
    expect(summarizeInput({ eventId: 4812 })).toBe("E4812");
    expect(summarizeInput({ days: 30 })).toBe("30");
  });
  test("empty or non-object input gives nothing; long text is cut", () => {
    expect(summarizeInput(undefined)).toBe("");
    expect(summarizeInput({})).toBe("");
    expect(summarizeInput({ query: "x".repeat(100) }).length).toBe(48);
  });
});

describe("stringifyForChip", () => {
  test("cuts a huge result", () => {
    const r = stringifyForChip({ rows: "y".repeat(10_000) });
    expect(r.cut).toBe(true);
    expect(r.text.length).toBe(4000);
    expect(stringifyForChip({ a: 1 }).cut).toBe(false);
  });
});

describe("latestCitations", () => {
  const item = { eventId: 1, title: "t", source: "s", date: "2026-12-10", nSources: 1, url: "u" };
  test("takes the newest message that has data-citations", () => {
    const msgs = [
      { parts: [{ type: "data-citations", data: { items: [{ ...item, eventId: 1 }] } }] },
      { parts: [{ type: "text" }] },
      { parts: [{ type: "data-citations", data: { items: [{ ...item, eventId: 2 }] } }] },
    ];
    expect(latestCitations(msgs).map((c) => c.eventId)).toEqual([2]);
  });
  test("none gives an empty list", () => {
    expect(latestCitations([{ parts: [{ type: "text" }] }])).toEqual([]);
  });
});

describe("describeChatError", () => {
  test("429 budget_exceeded carries the reset time", () => {
    const e = new ChatHttpError(429, {
      error: "budget_exceeded",
      spentUsd: 0.3,
      limitUsd: 0.3,
      resetsAt: "2026-12-11T00:00:00Z",
    });
    expect(describeChatError(e)).toEqual({
      kind: "budget",
      resetsAt: "2026-12-11T00:00:00Z",
      spentUsd: 0.3,
      limitUsd: 0.3,
    });
  });
  test("409 turn_in_progress is the busy case; any other 409 is generic", () => {
    expect(describeChatError(new ChatHttpError(409, { error: "turn_in_progress" }))).toEqual({
      kind: "busy",
    });
    expect(describeChatError(new ChatHttpError(409, { error: "other" })).kind).toBe("generic");
    expect(describeChatError(new ChatHttpError(409, null)).kind).toBe("generic");
  });
  test("401, 403 and anything else", () => {
    expect(describeChatError(new ChatHttpError(401, null)).kind).toBe("login");
    expect(describeChatError(new ChatHttpError(403, null)).kind).toBe("owner");
    expect(describeChatError(new ChatHttpError(429, { error: "other" })).kind).toBe("generic");
    expect(describeChatError(new ChatHttpError(500, null)).kind).toBe("generic");
    expect(describeChatError(new Error("stream interrupted")).kind).toBe("generic");
  });
});

describe("chat-format", () => {
  test("formatUsd", () => {
    expect(formatUsd(0.12)).toBe("$0,12");
    expect(formatUsd(0)).toBe("$0,00");
    expect(formatUsd(0.004)).toBe("<$0,01");
  });
  test("minutesUntil never goes negative and rounds up", () => {
    const now = new Date("2026-12-10T10:00:00Z");
    expect(minutesUntil("2026-12-10T15:12:00Z", now)).toBe(312);
    expect(minutesUntil("2026-12-10T10:00:30Z", now)).toBe(1);
    expect(minutesUntil("2026-12-10T09:00:00Z", now)).toBe(0);
    expect(minutesUntil("not a date", now)).toBe(0);
    expect(splitMinutes(312)).toEqual({ hours: 5, minutes: 12 });
  });
});
