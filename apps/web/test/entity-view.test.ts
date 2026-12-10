import { describe, expect, test } from "bun:test";
import { validateEntitySearch } from "../src/features/knowledge/entity-search.ts";
import {
  entitySegment,
  mentionsByRole,
  parseEntityId,
  roleActivity,
  showsStance,
  sortTimeline,
} from "../src/features/knowledge/entity-view.ts";
import { fixtureKnowledge } from "../src/features/knowledge/fixtures.ts";

describe("entity view", () => {
  test("đường dẫn trang thực thể: id đứng đầu, tên chỉ để đọc", () => {
    expect(entitySegment({ id: 1207, name: "Nova-7B" })).toBe("1207-nova-7b");
    expect(entitySegment({ id: 5, name: "Độ đo" })).toBe("5-do-do");
    expect(parseEntityId("1207-nova-7b")).toBe(1207);
    expect(parseEntityId("1207")).toBe(1207);
    expect(parseEntityId("nova-7b")).toBeNull();
    expect(parseEntityId("0")).toBeNull();
  });

  test("thái độ chỉ hiện cho cộng đồng và báo chí", () => {
    expect(showsStance({ role: "community", stance: "skeptical" })).toBe(true);
    expect(showsStance({ role: "press", stance: "neutral" })).toBe(true);
    expect(showsStance({ role: "official", stance: "supportive" })).toBe(false);
    expect(showsStance({ role: "community", stance: null })).toBe(false);
  });

  test("dòng thời gian cũ trước; ai nói gì theo thứ tự ưu tiên nguồn", async () => {
    const e = await fixtureKnowledge.getEntity(1207);
    const times = sortTimeline([...e.events].reverse()).map((x) => x.occurredAt);
    expect(times).toEqual([...times].sort());
    expect(mentionsByRole(e.events).map((g) => g.role)).toEqual([
      "official",
      "technical",
      "press",
      "community",
      "aggregator",
    ]);
  });

  test("tìm theo bí danh, không phân biệt dấu; lọc theo loại", async () => {
    const byAlias = await fixtureKnowledge.listEntities({
      q: "chu y thua",
      type: null,
      cursor: null,
    });
    expect(byAlias.items.map((x) => x.name)).toEqual(["Sparse attention"]);
    const libs = await fixtureKnowledge.listEntities({ q: "", type: "library", cursor: null });
    expect(libs.items.map((x) => x.name)).toEqual(["vLLM", "llama.cpp"]);
  });

  test("biểu đồ: đếm theo vai trò trong 24 giờ đầu, mỗi cột 4 giờ", () => {
    const mention = (role: "official" | "community", hours: number) => ({
      documentId: hours,
      role,
      stance: null,
      sourceName: "s",
      title: "t",
      url: "https://example.com",
      quote: null,
      publishedAt: new Date(Date.UTC(2026, 0, 1, hours)).toISOString(),
    });
    const events = [
      {
        eventId: 1,
        title: "e",
        kind: null,
        occurredAt: "2026-01-01T00:00:00.000Z",
        mentions: [mention("official", 0), mention("community", 4), mention("community", 24)],
      },
    ];
    const b = roleActivity(events, "2026-01-01T00:00:00.000Z");
    expect(b.map((x) => x.total)).toEqual([1, 1, 0, 0, 0, 0]);
    expect(b[1]?.counts.community).toBe(1);
  });

  test("tham số URL sai bị bỏ", () => {
    expect(validateEntitySearch({ q: "nova", type: "model" })).toEqual({
      q: "nova",
      type: "model",
    });
    expect(validateEntitySearch({ q: 3, type: "x" })).toEqual({});
  });
});
