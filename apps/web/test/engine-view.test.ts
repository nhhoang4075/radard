import { describe, expect, test } from "bun:test";
import { engineLayers } from "../src/features/engine/engine-view.ts";
import { engineDay } from "../src/features/engine/fixtures.ts";

const layer = (id: string, d = engineDay()) => {
  const found = engineLayers(d).find((l) => l.id === id);
  if (!found) throw new Error(id);
  return found;
};

describe("engine layers", () => {
  test("flags a failed run and a short digest", () => {
    expect(layer("collect").status).toBe("warn");
    expect(layer("digest").statusText).toBe("Gửi thiếu 1 tin");
  });
  test("leaves out what is unknown", () => {
    const d = engineDay();
    d.rank = { ...d.rank, candidates: null, passedGate: null, gate: null };
    expect(layer("gate", d).io).toBe("");
    expect(layer("gate", d).status).toBe("off");
    expect(layer("gate", d).blocks[0]?.sections.map((s) => s.title)).toEqual([
      "Mô hình: decide_topic_gate",
    ]);
  });
  test("handles a day without a digest", () => {
    const d = { ...engineDay(), digest: null };
    expect(layer("digest", d).statusText).toBe("Chưa gửi");
  });
});
