import { describe, expect, test } from "bun:test";
import { searchQuery, sinceOf, validateSearchState } from "../src/features/search/search-params.ts";

describe("search params", () => {
  test("keeps only valid values", () => {
    expect(validateSearchState({ q: "  mcp ", range: "7d", source: "hn", x: 1 })).toEqual({
      q: "mcp",
      range: "7d",
      source: "hn",
    });
    expect(validateSearchState({ q: " ", range: "1y", source: "reddit" })).toEqual({});
    expect(validateSearchState({ q: "a".repeat(300) }).q).toHaveLength(200);
  });
  test("ranges include both ends", () => {
    expect(sinceOf("2d", "2026-12-10")).toBe("2026-12-09");
    expect(sinceOf("7d", "2026-12-03")).toBe("2026-11-27");
  });
  test("query string", () => {
    expect(searchQuery({ q: "a&b", source: "arxiv", range: "30d" }, "2026-12-10")).toBe(
      "q=a%26b&since=2026-11-11&source=arxiv",
    );
  });
});
