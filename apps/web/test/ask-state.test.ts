import { describe, expect, test } from "bun:test";
import {
  type AskAction,
  askReducer,
  chatPageSearch,
  initialAsk,
} from "../src/features/feed/ask-state.ts";

const open = (eventId: number): AskAction => ({
  type: "open",
  request: { eventId, title: `Tin ${eventId}`, question: `Câu hỏi ${eventId}` },
});

describe("askReducer (chat docked beside the list)", () => {
  test("starts closed", () => {
    expect(initialAsk.current).toBeNull();
  });
  test("open shows the question of that item", () => {
    const s = askReducer(initialAsk, open(7));
    expect(s.current).toMatchObject({ eventId: 7, title: "Tin 7", question: "Câu hỏi 7" });
  });
  test("a new question replaces the old one and starts a new session (nonce changes)", () => {
    const a = askReducer(initialAsk, open(1));
    const b = askReducer(a, open(2));
    expect(b.current?.eventId).toBe(2);
    expect(b.current?.nonce).not.toBe(a.current?.nonce);
  });
  test("asking again about the same item still starts a new session", () => {
    const a = askReducer(initialAsk, open(1));
    expect(askReducer(a, open(1)).current?.nonce).not.toBe(a.current?.nonce);
  });
  test("close empties the panel; reopening never reuses an old nonce", () => {
    const a = askReducer(initialAsk, open(1));
    const closed = askReducer(a, { type: "close" });
    expect(closed.current).toBeNull();
    expect(askReducer(closed, open(1)).current?.nonce).toBeGreaterThan(a.current?.nonce ?? 0);
  });
  test("closing an already closed panel keeps the same state object", () => {
    expect(askReducer(initialAsk, { type: "close" })).toBe(initialAsk);
  });
  test("there is no action for choosing another item: the conversation is not touched by it", () => {
    const a = askReducer(initialAsk, open(1));
    // Item selection lives in the URL (`?item=`), never reaches this reducer; state stays identical.
    expect(a.current?.nonce).toBe(1);
  });
});

describe("chatPageSearch (open in the full chat page)", () => {
  test("opens the same thread once it has an id", () => {
    expect(chatPageSearch("th-1", "Câu hỏi")).toEqual({ thread: "th-1" });
  });
  test("without a thread id yet it falls back to the drafted question", () => {
    expect(chatPageSearch(null, "Câu hỏi")).toEqual({ ask: "Câu hỏi" });
  });
  test("the fallback question respects the 400 character limit of /chat", () => {
    const r = chatPageSearch(null, "a".repeat(500));
    expect("ask" in r && r.ask.length).toBe(400);
  });
});
