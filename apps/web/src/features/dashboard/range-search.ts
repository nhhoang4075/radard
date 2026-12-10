import { RANGES, type Range } from "./types.ts";

/** ?range=7d|30d|8w|quarter; anything else means the default and is left out of the URL. */
export function validateRangeSearch(s: Record<string, unknown>): { range?: Range } {
  return RANGES.includes(s.range as Range) ? { range: s.range as Range } : {};
}
