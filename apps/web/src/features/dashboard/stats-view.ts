/** Pure helpers of the dashboard: tile texts, bucket labels, heatmap steps. */
import { formatUsd } from "../../lib/chat-format.ts";
import { strings } from "../../lib/strings.vi.ts";
import type { Stats } from "./types.ts";

export const HEAT_STEPS = 6;

/** "19/10" for a bucket start (YYYY-MM-DD). */
export const bucketLabel = (start: string): string => `${start.slice(8, 10)}/${start.slice(5, 7)}`;

/** 0 for no event, then equal slices of the largest count up to HEAT_STEPS - 1. */
export function heatStep(value: number, max: number): number {
  if (value <= 0 || max <= 0) return 0;
  return Math.min(HEAT_STEPS - 1, Math.ceil((value / max) * (HEAT_STEPS - 1)));
}

const int = (n: number) => n.toLocaleString("vi-VN");
const percent = (share: number) => `${Math.round(share * 100)}%`;

export type Tile = { label: string; value: string; note: string };

/** The four tiles of the design. A null number shows "no data yet" with the reason. */
export function tiles(t: Stats["tiles"]): Tile[] {
  const s = strings.dashboard.tiles;
  const none = strings.dashboard.none;
  const cost = t.llmCostTodayUsd;
  const cap = t.llmCapUsd;
  return [
    {
      label: s.documents,
      value: t.documentsToday === null ? none : int(t.documentsToday),
      note: t.filteredShare === null ? s.noFilterShare : s.filtered(percent(t.filteredShare)),
    },
    {
      label: s.events,
      value: t.eventsToday === null ? none : int(t.eventsToday),
      note:
        t.compression === null
          ? s.noCompression
          : s.compression(t.compression.toLocaleString("vi-VN", { maximumFractionDigits: 1 })),
    },
    {
      label: s.alertRate,
      value: t.alertUpRate30d === null ? none : percent(t.alertUpRate30d),
      note: t.alertUpRate30d === null ? s.noAlerts : s.alertGoal,
    },
    {
      label: s.cost,
      value: cost === null ? none : formatUsd(cost),
      note:
        cost === null
          ? s.noCost
          : cap === null || cap <= 0
            ? s.noCap
            : s.ofCap(percent(cost / cap), formatUsd(cap)),
    },
  ];
}
