import { describe, expect, test } from "bun:test";
import { parseBlocks, parseInline } from "../src/lib/chat-text.ts";

describe("parseInline", () => {
  test("turns [E123] into a citation and keeps the text around it", () => {
    expect(parseInline("Tin này [E4812] quan trọng")).toEqual([
      { kind: "text", text: "Tin này " },
      { kind: "cite", eventId: 4812 },
      { kind: "text", text: " quan trọng" },
    ]);
  });

  test("two adjacent citations", () => {
    expect(parseInline("[E1][E2]")).toEqual([
      { kind: "cite", eventId: 1 },
      { kind: "cite", eventId: 2 },
    ]);
  });

  test("drops images completely (no leak channel through an image URL)", () => {
    expect(parseInline("a ![x](https://evil.example/p.png?d=secret) b")).toEqual([
      { kind: "text", text: "a  b" },
    ]);
  });

  test("a link keeps only its label, the URL is never kept", () => {
    const out = parseInline("xem [bài này](https://evil.example/steal) nhé");
    expect(out).toEqual([{ kind: "text", text: "xem bài này nhé" }]);
  });

  test("raw HTML stays text (rendered by React as text, never as markup)", () => {
    expect(parseInline('<img src="x" onerror="alert(1)">')).toEqual([
      { kind: "text", text: '<img src="x" onerror="alert(1)">' },
    ]);
  });

  test("bold and code", () => {
    expect(parseInline("**đậm** và `mã`")).toEqual([
      { kind: "bold", text: "đậm" },
      { kind: "text", text: " và " },
      { kind: "code", text: "mã" },
    ]);
  });

  test("an unfinished token while streaming stays plain text", () => {
    expect(parseInline("xem [E48")).toEqual([{ kind: "text", text: "xem [E48" }]);
    expect(parseInline("![x](htt")).toEqual([{ kind: "text", text: "![x](htt" }]);
  });
});

describe("parseBlocks", () => {
  test("paragraphs split by a blank line", () => {
    const b = parseBlocks("một\nhai\n\nba");
    expect(b.map((x) => x.kind)).toEqual(["p", "p"]);
  });

  test("numbered and bulleted lists", () => {
    const b = parseBlocks("Có hai tin:\n1. A [E1]\n2. B\n- c\n- d");
    expect(b.map((x) => x.kind)).toEqual(["p", "ol", "ul"]);
    const ol = b[1];
    expect(ol?.kind === "ol" && ol.items.length).toBe(2);
  });

  test("code fence is kept verbatim, an unclosed fence too", () => {
    expect(parseBlocks("```\na [E1]\n```")).toEqual([{ kind: "pre", text: "a [E1]" }]);
    expect(parseBlocks("```\nđang viết")).toEqual([{ kind: "pre", text: "đang viết" }]);
  });

  test("heading becomes an h block", () => {
    expect(parseBlocks("## Tiêu đề")[0]?.kind).toBe("h");
  });

  test("empty text gives no blocks", () => {
    expect(parseBlocks("")).toEqual([]);
  });
});
