import { describe, expect, test } from "bun:test";
import { fakeStats } from "../src/features/dashboard/fixtures.ts";
import { validateRangeSearch } from "../src/features/dashboard/range-search.ts";
import { bucketLabel, HEAT_STEPS, heatStep, tiles } from "../src/features/dashboard/stats-view.ts";
import { RANGES } from "../src/features/dashboard/types.ts";

const empty = {
  documentsToday: 0,
  filteredShare: null,
  eventsToday: 0,
  compression: null,
  alertUpRate30d: null,
  llmCostTodayUsd: 0,
  llmCapUsd: null,
};

describe("dashboard helpers", () => {
  test("always four tiles; a null number says there is none and why", () => {
    const t = tiles(empty);
    expect(t).toHaveLength(4);
    expect(t[2]?.value).toBe("Chưa có");
    expect(t.map((x) => x.note)).toEqual([
      "chưa có tài liệu để tính tỉ lệ lọc",
      "chưa có sự kiện để tính tỉ lệ nén",
      "chưa có alert nào",
      "chưa đặt trần chi phí",
    ]);
  });

  test("real numbers are shown as in the design", () => {
    const t = tiles({ ...fakeStats("8w").tiles, compression: 25, alertUpRate30d: 0.74 });
    expect(t[0]?.value).toBe("1.038");
    expect(t[0]?.note).toBe("75% bị lọc trước LLM");
    expect(t[1]?.note).toBe("nén 25 : 1");
    expect(t[2]?.value).toBe("74%");
    expect(t[3]?.note).toStartWith("21% trần $1");
  });

  test("heat steps: zero is the lightest, the maximum the darkest", () => {
    expect(heatStep(0, 10)).toBe(0);
    expect(heatStep(1, 10)).toBe(1);
    expect(heatStep(10, 10)).toBe(HEAT_STEPS - 1);
    expect(heatStep(3, 0)).toBe(0);
  });

  test("bucket labels and range parameter", () => {
    expect(bucketLabel("2026-10-19")).toBe("19/10");
    expect(validateRangeSearch({ range: "30d" })).toEqual({ range: "30d" });
    expect(validateRangeSearch({ range: "1y" })).toEqual({});
  });

  test("fake data: every series has one count per bucket", () => {
    for (const range of RANGES) {
      const s = fakeStats(range);
      for (const row of [...s.topics, ...s.entities])
        expect(row.counts).toHaveLength(s.buckets.length);
    }
  });
});
