/** Fake knowledge data for the preview `/_design/knowledge` and the feed preview. All names are invented. */

import { HttpError } from "../../lib/api.ts";
import { slugify } from "./entity-view.ts";
import type { KnowledgeClient } from "./knowledge-client.ts";
import {
  ENTITY_TYPES,
  type EntityDetail,
  type EntityEvent,
  type EntityRef,
  type EntitySummary,
  type Mention,
} from "./types.ts";
import { weekMap } from "./week-map-data.ts";

const at = (day: number, hour: number) =>
  new Date(Date.UTC(2026, 11, day, hour - 7, 0)).toISOString();

let doc = 0;
const m = (
  role: Mention["role"],
  stance: Mention["stance"],
  sourceName: string,
  title: string,
  quote: string | null,
  publishedAt: string,
): Mention => ({
  documentId: ++doc,
  role,
  stance,
  sourceName,
  title,
  url: `https://example.com/d${doc}`,
  quote,
  publishedAt,
});

const NOVA: EntityEvent[] = [
  {
    eventId: 1101,
    title: "Lab Alpha phát hành Nova-7B",
    kind: "release",
    occurredAt: at(3, 8),
    mentions: [
      m(
        "official",
        null,
        "Blog Lab Alpha",
        "Giới thiệu Nova-7B",
        "Nhỏ nhưng mạnh nhất trong nhóm 7B cho trích xuất JSON",
        at(3, 8),
      ),
      m(
        "technical",
        null,
        "GitHub",
        "lab-alpha/nova-7b v1.0",
        "Model card ghi tinh chỉnh từ Base-8B",
        at(3, 9),
      ),
      m(
        "community",
        "skeptical",
        "Hacker News",
        "Nova-7B (312 điểm)",
        "Đo lại chỉ được 76",
        at(3, 15),
      ),
      m(
        "press",
        "neutral",
        "TechNews",
        "Lab Alpha ra model 7B mới",
        "Đưa tin phát hành",
        at(3, 17),
      ),
      ...(
        [
          ["official", 8],
          ["press", 13],
          ["community", 13],
          ["community", 14],
          ["community", 14],
          ["technical", 16],
          ["press", 17],
          ["community", 18],
          ["community", 19],
          ["press", 21],
          ["community", 22],
          ["community", 23],
          ["aggregator", 29],
        ] as const
      ).map(([role, hour], i) =>
        m(
          role,
          role === "community" || role === "press" ? "neutral" : null,
          `Nguồn ${i + 1}`,
          "Nhắc đến Nova-7B",
          null,
          at(3, hour),
        ),
      ),
    ],
  },
  {
    eventId: 1108,
    title: "Cộng đồng đo lại ExtractBench trên Nova-7B",
    kind: "benchmark_result",
    occurredAt: at(4, 10),
    mentions: [
      m(
        "community",
        "skeptical",
        "Hacker News",
        "ExtractBench rerun",
        "Điểm thấp hơn công bố 6 điểm",
        at(4, 10),
      ),
      m(
        "community",
        "supportive",
        "Reddit",
        "Nova-7B trên máy cá nhân",
        "Chạy ổn trong 8GB",
        at(4, 12),
      ),
    ],
  },
  {
    eventId: 1115,
    title: "Nova-7B có trên Ollama",
    kind: "update",
    occurredAt: at(5, 9),
    mentions: [m("aggregator", null, "Bản tin tuần", "Có gì mới tuần này", null, at(5, 9))],
  },
];

const summary = (
  id: number,
  type: EntitySummary["type"],
  name: string,
  mentionCount: number,
  sourceCount: number,
  status: EntitySummary["status"] = "official",
): EntitySummary => ({ id, type, name, status, firstSeenAt: at(3, 8), mentionCount, sourceCount });

const ENTITIES: (EntitySummary & { aliases: string[] })[] = [
  {
    ...summary(
      1207,
      "model",
      "Nova-7B",
      NOVA.flatMap((e) => e.mentions).length,
      new Set(NOVA.flatMap((e) => e.mentions).map((x) => x.sourceName)).size,
    ),
    aliases: ["nova-7b", "Nova 7B", "Alpha 7B"],
  },
  { ...summary(1208, "model", "Nova-7B-Instruct", 2, 2), aliases: ["nova-7b-instruct"] },
  { ...summary(31, "organization", "Lab Alpha", 11, 5), aliases: ["Alpha Labs"] },
  { ...summary(88, "library", "vLLM", 24, 9), aliases: ["vllm-project"] },
  { ...summary(90, "library", "llama.cpp", 19, 7), aliases: [] },
  { ...summary(402, "technique", "Sparse attention", 6, 3), aliases: ["chú ý thưa"] },
  { ...summary(55, "benchmark", "ExtractBench", 4, 2), aliases: [] },
  { ...summary(960, "product", "Alpha API", 1, 1, "temp"), aliases: [] },
];

/** Chips for a fake feed item or event; varies with the id so the preview shows 0, 2 and many. */
export function fakeEntitiesFor(eventId: number): EntityRef[] {
  const pick = eventId % 3 === 0 ? [] : eventId % 3 === 1 ? [0, 2, 3, 5, 6] : [3, 4];
  return pick.flatMap((i) => {
    const e = ENTITIES[i];
    return e ? [{ id: e.id, type: e.type, name: e.name }] : [];
  });
}

const wait = () => new Promise((r) => setTimeout(r, 150));
const PAGE = 6;

export const fixtureKnowledge: KnowledgeClient = {
  async listEntities({ q, type, cursor }) {
    await wait();
    const needle = slugify(q);
    const found = ENTITIES.filter(
      (e) =>
        (type === null || e.type === type) &&
        [e.name, ...e.aliases].some((n) => slugify(n).includes(needle)),
    );
    const start = cursor ? Number(cursor) : 0;
    return {
      items: found.slice(start, start + PAGE).map(({ aliases: _, ...e }) => e),
      nextCursor: start + PAGE < found.length ? String(start + PAGE) : null,
    };
  },
  getMap: async () => weekMap(),
  async getOverview() {
    await wait();
    const byType = Object.fromEntries(
      ENTITY_TYPES.map((x) => [x, ENTITIES.filter((e) => e.type === x).length]),
    );
    const official = ENTITIES.filter((e) => e.status === "official").length;
    return {
      total: ENTITIES.length,
      official,
      temp: ENTITIES.length - official,
      byType,
      mentions: 6195,
      mentions7d: 1800,
      new7d: 700,
      rising: ENTITIES.slice(0, 10).map((e, i) => ({
        id: e.id,
        type: e.type,
        name: e.name,
        mentions7d: 60 - i * 5,
        mentionsPrev7d: 10 - i,
      })),
      newest: ENTITIES.slice(0, 10).map((e, i) => ({
        id: e.id,
        type: e.type,
        name: e.name,
        mentions7d: 24 - i * 2,
      })),
      daily: Array.from({ length: 28 }, (_, i) => ({
        date: new Date(Date.UTC(2026, 10, 13 + i)).toISOString().slice(0, 10),
        mentions: 120 + ((i * 53) % 170),
      })),
      extractedEvents: 1266,
      lastExtractedAt: "2026-12-10T07:14:05.000Z",
    };
  },
  async getEntity(id): Promise<EntityDetail> {
    await wait();
    const e = ENTITIES.find((x) => x.id === id);
    if (!e) throw new HttpError(404);
    return { ...e, events: id === 1207 ? NOVA : NOVA.slice(0, 1) };
  },
};
