/** Search state that lives in the URL: ?q=&range=&source=. Pure, so it can be tested without a browser. */
export const RANGES = ["2d", "7d", "30d"] as const;
export const SOURCES = ["hn", "arxiv", "github"] as const;
export type Range = (typeof RANGES)[number];
export type Source = (typeof SOURCES)[number];
export type SearchState = { q?: string; range?: Range; source?: Source };

export const MAX_QUERY = 200;

export function validateSearchState(s: Record<string, unknown>): SearchState {
  const q = typeof s.q === "string" ? s.q.trim().slice(0, MAX_QUERY) : "";
  const range = RANGES.find((r) => r === s.range);
  const source = SOURCES.find((x) => x === s.source);
  return { ...(q ? { q } : {}), ...(range ? { range } : {}), ...(source ? { source } : {}) };
}

/** First day of the range, as YYYY-MM-DD in Vietnam time; both ends are inclusive. */
export function sinceOf(range: Range, today: string): string {
  const days = { "2d": 2, "7d": 7, "30d": 30 }[range];
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - (days - 1));
  return d.toISOString().slice(0, 10);
}

/** Query string of `GET /api/search`; `q` must be set. */
export function searchQuery(state: SearchState, today: string): string {
  const p = new URLSearchParams({ q: state.q ?? "" });
  if (state.range) p.set("since", sinceOf(state.range, today));
  if (state.source) p.set("source", state.source);
  return p.toString();
}
