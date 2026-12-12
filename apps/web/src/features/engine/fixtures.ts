/** Fake day for /_design/engine. */
import type { EngineClient } from "./engine-client.ts";
import type { EngineData, SourceRuns } from "./types.ts";

const source = (
  name: string,
  kind: string,
  runs: number,
  failedRuns: number,
  fetched: number,
  fresh: number,
): SourceRuns => ({
  name,
  kind,
  enabled: true,
  cadence: "*/15 * * * *",
  runs,
  failedRuns,
  fetched,
  new: fresh,
  lastRunAt: "2026-12-09T23:45:00.000Z",
  lastStatus: failedRuns ? "error" : "ok",
  lastError: failedRuns ? "HTTP 429" : null,
});

export const engineDay = (date = "2026-12-10"): EngineData => ({
  date,
  period: { start: "2026-12-09T00:00:00.000Z", end: "2026-12-10T00:00:00.000Z" },
  dates: ["2026-12-10", "2026-12-09", "2026-12-08"],
  collect: {
    sources: [
      source("Hacker News", "hn", 96, 0, 612, 118),
      source("arXiv", "arxiv", 2, 1, 240, 24),
      source("GitHub", "github", 2, 0, 40, 6),
    ],
    linkedPages: { ok: 39, blocked: 2, skipped: 5, failed: 1 },
  },
  process: { documents: 148, events: 141, merged: { url: 3, vector: 4, decision: 0 } },
  rank: {
    candidates: 141,
    passedGate: 22,
    gate: { inBand: 31, asked: 31, passed: 9, rejected: 22, fallback: 0 },
    rejected: { floor: 7 },
    selected: 15,
    feedFloor: 0.59,
    ms: 2400,
    taste: { scored: 22 },
    signals: { refreshed: 22 },
  },
  knowledge: { enabled: false, mentions: 0, entities: 0 },
  digest: { status: "sent", sentAt: "2026-12-10T00:00:12.000Z", planned: 8, sent: 7, error: null },
  feedback: { up: 2, down: 1 },
  llm: [
    {
      task: "decide_topic_gate",
      calls: 31,
      failed: 0,
      inputTokens: 18_400,
      outputTokens: 620,
      costUsd: 0.004,
    },
    { task: "digest", calls: 1, failed: 0, inputTokens: 5_200, outputTokens: 900, costUsd: 0.002 },
  ],
});

export const fixtureEngine: EngineClient = async (date) => {
  await new Promise((r) => setTimeout(r, 300));
  return engineDay(date);
};
