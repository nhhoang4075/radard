import { describe, expect, test } from "bun:test";
import { buildConfig, cadenceText, statusOf } from "../src/features/sources/source-view.ts";
import type { Source } from "../src/features/sources/types.ts";

const base: Source = {
  id: 1,
  name: "x",
  kind: "hn",
  cadence: "*/15 * * * *",
  enabled: true,
  config: {},
  lastRun: null,
  new24h: 0,
  lastNewAt: null,
  notModifiedRatio: null,
  status: null,
};

describe("sources page", () => {
  test("words the common schedules and keeps the others", () => {
    expect(cadenceText("*/15 * * * *")).toBe("15 phút");
    expect(cadenceText("0 */3 * * *")).toBe("3 giờ");
    expect(cadenceText("0 1 * * *")).toBe("1 lần/ngày");
    expect(cadenceText("0 1 * * 1")).toBe("0 1 * * 1");
  });
  test("says how long a source has been silent", () => {
    const now = Date.parse("2026-12-15T00:00:00Z");
    const silent: Source = { ...base, status: "silent", lastNewAt: "2026-12-01T00:00:00Z" };
    expect(statusOf(silent, now)).toEqual(["warn", "im lặng 14 ngày"]);
    expect(statusOf({ ...base, enabled: false }, now)).toEqual(["off", "đang tắt"]);
  });
  test("leaves empty config fields out", () => {
    expect(buildConfig("arxiv", { categories: "cs.CL, cs.AI", lookbackDays: "" }, false)).toEqual({
      categories: ["cs.CL", "cs.AI"],
      vectorJoin: false,
    });
  });
});
