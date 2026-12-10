import { describe, expect, test } from "bun:test";
import { backbone } from "../src/features/knowledge/map-lines.ts";

const edge = (a: number, b: number, n: number) => ({ a, b, stories: Array(n).fill("x") });

describe("map lines at rest", () => {
  test("hides a line that is weak for both of its ends", () => {
    const clique = [1, 2, 3, 4].flatMap((a) =>
      [1, 2, 3, 4].filter((b) => b > a).map((b) => edge(a, b, 5)),
    );
    const weak = edge(1, 2, 1);
    expect(backbone([...clique, weak]).has(weak)).toBe(false);
  });
  test("keeps the only line of an entity, however weak", () => {
    const only = edge(9, 1, 1);
    const busy = [2, 3, 4, 5].map((b) => edge(1, b, 5));
    expect(backbone([...busy, only]).has(only)).toBe(true);
  });
});
