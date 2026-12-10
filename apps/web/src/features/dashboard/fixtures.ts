/** Fake dashboard numbers for the preview `/_design/dashboard` and tests. All names are invented. */
import type { StatsClient } from "./stats-client.ts";
import type { Range, Stats } from "./types.ts";

const SHAPE: Record<Range, { n: number; step: number; bucket: Stats["bucket"] }> = {
  "7d": { n: 7, step: 1, bucket: "day" },
  "30d": { n: 5, step: 7, bucket: "week" },
  "8w": { n: 8, step: 7, bucket: "week" },
  quarter: { n: 13, step: 7, bucket: "week" },
};
const LAST_MONDAY = Date.UTC(2026, 11, 7);

/** A steady trend with a little wobble; the same input always gives the same numbers. */
const series = (n: number, from: number, rise: number, seed: number) =>
  Array.from({ length: n }, (_, i) =>
    Math.max(0, Math.round(from + i * rise + ((i * seed) % 3) - 1)),
  );

export function fakeStats(range: Range): Stats {
  const { n, step, bucket } = SHAPE[range];
  return {
    range,
    bucket,
    refreshedAt: "2026-12-10T05:00:00.000Z",
    tiles: {
      documentsToday: 1038,
      filteredShare: 0.75,
      eventsToday: 42,
      compression: 24.7,
      alertUpRate30d: null,
      llmCostTodayUsd: 0.21,
      llmCapUsd: 1,
    },
    buckets: Array.from({ length: n }, (_, i) => ({
      start: new Date(LAST_MONDAY - (n - 1 - i) * step * 86_400_000).toISOString().slice(0, 10),
      partial: i === n - 1,
    })),
    topics: [
      { slug: "agent-memory", name: "agent memory", counts: series(n, 4, 2.4, 2) },
      { slug: "mcp", name: "MCP", counts: series(n, 9, 0.6, 5) },
      { slug: "small-models", name: "small models", counts: series(n, 6, 0.5, 7) },
    ],
    entities: ["Lab Alpha", "Lab Beta", "pgvector", "LangGraph", "MCP SDK"].map((name, i) => ({
      id: i + 1,
      name,
      type: "library",
      counts: series(n, 2 + i, i % 2 === 0 ? 0.9 : 0.1, i + 2),
    })),
  };
}

export const fixtureStats: StatsClient = async (range) => fakeStats(range);
