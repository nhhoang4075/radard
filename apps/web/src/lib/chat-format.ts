/** "$0,12" for the daily chat budget; amounts under one cent read "<$0,01". */
export function formatUsd(n: number): string {
  if (n > 0 && n < 0.01) return "<$0,01";
  return `$${n.toFixed(2).replace(".", ",")}`;
}

/** Whole minutes until `resetsAt`, never negative; invalid dates count as 0. */
export function minutesUntil(resetsAt: string, now: Date = new Date()): number {
  const t = Date.parse(resetsAt);
  if (!Number.isFinite(t)) return 0;
  return Math.max(0, Math.ceil((t - now.getTime()) / 60_000));
}

/** { hours, minutes } split of a minute count, for the "resets in 5 h 12 min" text. */
export function splitMinutes(total: number): { hours: number; minutes: number } {
  return { hours: Math.floor(total / 60), minutes: total % 60 };
}
