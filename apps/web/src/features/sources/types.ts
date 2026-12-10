/** `/api/sources` (contract: docs/sources-api.md). */
export type LastRun = {
  startedAt: string;
  finishedAt: string | null;
  status: "running" | "ok" | "not_modified" | "behind" | "error";
  nFetched: number | null;
  nNew: number | null;
  error: string | null;
  note: string | null;
};

export type Source = {
  id: number;
  name: string;
  kind: string;
  /** 5-field cron, UTC. */
  cadence: string;
  enabled: boolean;
  config: Record<string, unknown> | null;
  lastRun: LastRun | null;
  new24h: number;
  lastNewAt: string | null;
  notModifiedRatio: number | null;
  status: "healthy" | "silent" | "error" | null;
};

export type SourceList = { sources: Source[]; kinds: string[] };

export type SourceInput = {
  name: string;
  cadence: string;
  config?: Record<string, unknown>;
  enabled?: boolean;
};
