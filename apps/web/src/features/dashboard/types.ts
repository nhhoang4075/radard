/** GET /api/stats (docs/stats-api.md on the backend branch). Local types until the typed client has the route. */
export const RANGES = ["7d", "30d", "8w", "quarter"] as const;
export type Range = (typeof RANGES)[number];
export const DEFAULT_RANGE: Range = "8w";

export type Stats = {
  range: Range;
  bucket: "day" | "week";
  refreshedAt: string;
  tiles: {
    documentsToday: number | null;
    filteredShare: number | null;
    eventsToday: number | null;
    compression: number | null;
    alertUpRate30d: number | null;
    llmCostTodayUsd: number | null;
    llmCapUsd: number | null;
  };
  buckets: { start: string; partial: boolean }[];
  topics: { slug: string; name: string; counts: number[] }[];
  entities: { id: number; name: string; type: string; counts: number[] }[];
};
