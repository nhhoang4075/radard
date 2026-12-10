import { HttpError } from "../../lib/api.ts";
import { queryKeys } from "../../lib/query-keys.ts";
import type { Range, Stats } from "./types.ts";

export type StatsClient = (range: Range) => Promise<Stats>;

export const fetchStats: StatsClient = async (range) => {
  const res = await fetch(`/api/stats?range=${range}`);
  if (!res.ok) throw new HttpError(res.status);
  return (await res.json()) as Stats;
};

let client = fetchStats;
export const setStatsClient = (c: StatsClient): void => {
  client = c;
};
export const resetStatsClient = (): void => {
  client = fetchStats;
};

export const statsQuery = (range: Range) => ({
  queryKey: queryKeys.stats(range),
  queryFn: () => client(range),
  retry: false,
  staleTime: 5 * 60_000,
});
