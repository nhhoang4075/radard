/** `GET /api/search` (contract: docs/search-api.md). Replaceable, so the preview page can use fake data. */
export type SearchHit = {
  eventId: number;
  title: string;
  date: string;
  source: string;
  nSources: number;
  /** http(s) link or empty. */
  url: string;
  /** Text taken from the web: show as plain text only. */
  snippet: string;
};

export type SearchFetch = (query: string) => Promise<SearchHit[]>;

const fetchSearch: SearchFetch = async (query) => {
  const res = await fetch(`/api/search?${query}`, { credentials: "same-origin" });
  if (!res.ok) throw new Error(`search ${res.status}`);
  return ((await res.json()) as { hits: SearchHit[] }).hits;
};

let current: SearchFetch = fetchSearch;
export const searchHits: SearchFetch = (query) => current(query);
export const setSearchFetch = (f: SearchFetch): void => {
  current = f;
};
export const resetSearchFetch = (): void => {
  current = fetchSearch;
};
