/** `GET /api/engine` (contract: docs/engine-api.md). */
export type SourceRuns = {
  name: string;
  kind: string;
  enabled: boolean;
  cadence: string;
  runs: number;
  failedRuns: number;
  fetched: number;
  new: number;
  lastRunAt: string | null;
  lastStatus: string | null;
  lastError: string | null;
};

export type LlmRow = {
  task: string;
  calls: number;
  failed: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
};

export type EngineData = {
  date: string;
  period: { start: string; end: string };
  dates: string[];
  collect: {
    sources: SourceRuns[];
    linkedPages: { ok: number; blocked: number; skipped: number; failed: number };
  };
  process: {
    documents: number;
    events: number;
    merged: { url: number; vector: number; decision: number };
  };
  rank: {
    candidates: number | null;
    passedGate: number | null;
    gate: {
      inBand: number;
      asked: number;
      passed: number;
      rejected: number;
      fallback: number;
    } | null;
    rejected: Record<string, number> | null;
    selected: number | null;
    feedFloor: number | null;
    ms: number | null;
    /** Events scored against the scoring guide (L), and events whose signals were refreshed. Optional. */
    taste?: { scored: number } | null;
    signals?: { refreshed: number } | null;
  };
  /** Entity extraction, its own job after the digest. Optional: absent when the API does not report it. */
  knowledge?: { enabled: boolean; mentions: number; entities: number } | null;
  digest: {
    status: "sending" | "sent" | "failed";
    sentAt: string | null;
    planned: number;
    sent: number;
    error: string | null;
  } | null;
  feedback: { up: number; down: number };
  llm: LlmRow[];
};
