import { describe, expect, test } from "bun:test";
import { addMonths, monthGrid } from "../src/features/feed/calendar.ts";

describe("day picker grid", () => {
  test("weeks start on Monday and every day of the month is there", () => {
    const g = monthGrid("2026-12"); // 1 December 2026 is a Tuesday
    expect(g.slice(0, 2)).toEqual([null, "2026-12-01"]);
    expect(g.filter(Boolean)).toHaveLength(31);
    expect(monthGrid("2026-02").filter(Boolean)).toHaveLength(28);
  });
  test("month steps cross the year", () => {
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2026-01", -1)).toBe("2025-12");
  });
});
