/** Fake sources for /_design/sources. */
import { type SourcesClient, SourcesError } from "./sources-client.ts";
import type { Source } from "./types.ts";

const wait = () => new Promise((r) => setTimeout(r, 300));
const before = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const source = (
  id: number,
  name: string,
  kind: string,
  cadence: string,
  minutes: number,
  new24h: number,
  extra: Partial<Source> = {},
): Source => ({
  id,
  name,
  kind,
  cadence,
  enabled: true,
  config: {},
  lastRun: {
    startedAt: before(minutes),
    finishedAt: before(minutes),
    status: "ok",
    nFetched: 30,
    nNew: 4,
    error: null,
    note: null,
  },
  new24h,
  lastNewAt: before(minutes),
  notModifiedRatio: null,
  status: "healthy",
  ...extra,
});

export function fixtureSourcesClient(): SourcesClient {
  const list: Source[] = [
    source(1, "Hacker News", "hn", "*/15 * * * *", 2, 214, { config: { backfillHours: 24 } }),
    source(2, "arXiv cs.CL/AI/LG/MA", "arxiv", "0 1 * * *", 540, 486, {
      config: { categories: ["cs.CL", "cs.AI", "cs.LG", "cs.MA"] },
    }),
    source(3, "GitHub releases", "github", "0 * * * *", 18, 27, {
      config: { repos: ["vllm-project/vllm", "ggml-org/llama.cpp"] },
    }),
    source(4, "GitHub repo mới", "github_new_repos", "0 23 * * *", 700, 0, {
      status: "silent",
      lastNewAt: before(14 * 24 * 60),
    }),
    source(5, "GitHub trending", "github_trending", "0 */3 * * *", 40, 12, {
      config: null,
      status: "error",
    }),
  ];
  const failing = list[4]?.lastRun;
  if (failing) Object.assign(failing, { status: "error", error: "HTTP 429 rate limited" });
  const find = (id: number) => {
    const s = list.find((x) => x.id === id);
    if (!s) throw new SourcesError(404, "not_found");
    return s;
  };
  return {
    list: async () => {
      await wait();
      return {
        sources: structuredClone(list),
        kinds: ["hn", "arxiv", "github", "github_new_repos", "github_trending"],
      };
    },
    create: async (body) => {
      await wait();
      if (list.some((s) => s.name === body.name)) throw new SourcesError(409, "name_taken");
      const s = source(list.length + 1, body.name, body.kind, body.cadence, 0, 0, {
        config: body.config ?? null,
        lastRun: null,
        lastNewAt: null,
        status: null,
      });
      list.push(s);
      return structuredClone(s);
    },
    update: async (id, body) => {
      await wait();
      const s = Object.assign(find(id), body);
      if (body.enabled === false) s.status = null;
      return structuredClone(s);
    },
    run: async (id) => {
      await wait();
      find(id);
      return { jobId: `job-${id}` };
    },
  };
}
