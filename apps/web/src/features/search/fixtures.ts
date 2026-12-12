/** Fake results for /_design/search. Typing "lỗi" shows the error state, "zzz" the empty one. */
import type { FeedClient } from "../../lib/feed-client.ts";
import { fixtureClient } from "../feed/fixtures.ts";
import type { SearchFetch, SearchHit } from "./search-client.ts";

const hit = (
  eventId: number,
  title: string,
  source: string,
  date: string,
  nSources: number,
  snippet: string,
): SearchHit => ({ eventId, title, source, date, nSources, snippet, url: "https://example.com/" });

const HITS: SearchHit[] = [
  hit(
    1101,
    "Show HN: I built 5 MCP servers for compliance and trade",
    "Hacker News",
    "2026-12-09",
    1,
    "A set of MCP servers that expose trade compliance data to agents, with <b>no markup</b> rendered.",
  ),
  hit(
    1102,
    "PostHog MCP Leaderboard",
    "Hacker News",
    "2026-12-08",
    2,
    "Which tools agents actually call through MCP, ranked by weekly usage across public projects.",
  ),
  hit(
    1103,
    "bbylw/rea-cn: reverse engineer anything through one MCP server",
    "GitHub",
    "2026-12-08",
    1,
    "One server that wraps several reverse engineering tools behind the Model Context Protocol.",
  ),
  hit(
    1104,
    "Tool-use agents under adversarial MCP responses",
    "arXiv",
    "2026-12-06",
    3,
    "We study how agents behave when a connected server returns misleading results, and propose a benchmark.",
  ),
  hit(
    1105,
    "OpenTodo, a Todoist killer with MCP integration",
    "Hacker News",
    "2026-12-05",
    1,
    "An open source task manager that agents can read and update.",
  ),
];

/** The detail panel of the preview shows the same event as the clicked result. */
export const fixtureEvent: FeedClient["getEvent"] = async (eventId) => {
  const h = HITS.find((x) => x.eventId === eventId);
  if (!h) throw new Error("fixture");
  // Any feed fixture supplies the fields the panel does not show.
  const base = await fixtureClient.getEvent(1101);
  return {
    ...base,
    eventId,
    title: h.title,
    summary: h.snippet,
    docs: [{ title: h.title, url: h.url, sourceName: h.source, publishedAt: h.date }],
  };
};

export const fixtureSearch: SearchFetch = async (query) => {
  const p = new URLSearchParams(query);
  const q = (p.get("q") ?? "").toLowerCase();
  await new Promise((r) => setTimeout(r, 400));
  if (q === "lỗi") throw new Error("fixture");
  if (q === "zzz") return [];
  const source = p.get("source");
  const since = p.get("since");
  return HITS.filter(
    (h) =>
      (!source || h.source.toLowerCase().replace("hacker news", "hn") === source) &&
      (!since || h.date >= since),
  );
};
