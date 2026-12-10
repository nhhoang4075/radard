/**
 * Read model of the Sources page (docs/sources-api.md): each source with its newest run, new documents
 * and health.
 */
import { type Database, fetchRuns, sources } from "@radard/db";
import { desc, eq, gt, isNotNull, sql } from "drizzle-orm";
import { publicConfig } from "../sources/config.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MIN_HISTORY_MS = 7 * DAY;
const MIN_SILENCE_MS = DAY;

export interface Arrivals {
  first: number;
  last: number;
  maxGapMs: number;
}

/** Silent against the source's own rhythm: quiet for over twice its longest usual gap. */
export function isSilent(a: Arrivals | undefined, now: number): boolean {
  if (!a || a.last - a.first < MIN_HISTORY_MS) return false;
  return now - a.last > Math.max(2 * a.maxGapMs, MIN_SILENCE_MS);
}

export async function readSources(db: Database, opts: { now: Date; id?: number }) {
  const { now, id } = opts;
  const rows = await db
    .select()
    .from(sources)
    .where(id === undefined ? undefined : eq(sources.id, id))
    .orderBy(sources.id);

  const newestRun = (finishedOnly: boolean) =>
    db
      .selectDistinctOn([fetchRuns.sourceId])
      .from(fetchRuns)
      .where(finishedOnly ? isNotNull(fetchRuns.finishedAt) : undefined)
      .orderBy(fetchRuns.sourceId, desc(fetchRuns.startedAt), desc(fetchRuns.id));
  const latest = new Map((await newestRun(false)).map((r) => [r.sourceId, r]));
  const finished = new Map((await newestRun(true)).map((r) => [r.sourceId, r]));

  // The 90 days are counted back from each source's own latest document, so a long dead source
  // keeps its history.
  const since = new Date(now.getTime() - DAY).toISOString();
  const arrivals = await db.execute(sql`
    with latest as (select source_id, max(fetched_at) as at from documents group by source_id),
    gaps as (
      select d.source_id, d.fetched_at,
             d.fetched_at - lag(d.fetched_at) over (partition by d.source_id order by d.fetched_at) as gap
      from documents d join latest l on l.source_id = d.source_id
      where d.fetched_at >= l.at - interval '90 days'
    )
    select source_id::int as id,
           extract(epoch from min(fetched_at))::float8 * 1000 as first,
           extract(epoch from max(fetched_at))::float8 * 1000 as last,
           coalesce(extract(epoch from max(gap)), 0)::float8 * 1000 as max_gap,
           (count(*) filter (where fetched_at > ${since}::timestamptz))::int as new_24h
    from gaps group by source_id`);
  const stats = new Map(
    (
      arrivals as unknown as Array<{
        id: number;
        first: number;
        last: number;
        max_gap: number;
        new_24h: number;
      }>
    ).map((r) => [r.id, r]),
  );

  // Same 24 hours as `new24h`. Runs without counts are left out by `sum`.
  const requests = await db
    .select({
      sourceId: fetchRuns.sourceId,
      sent: sql<number>`coalesce(sum(${fetchRuns.nRequests}), 0)::int`,
      notModified: sql<number>`coalesce(sum(${fetchRuns.nNotModified}), 0)::int`,
    })
    .from(fetchRuns)
    .where(gt(fetchRuns.startedAt, new Date(now.getTime() - DAY)))
    .groupBy(fetchRuns.sourceId);
  const conditional = new Map(requests.map((r) => [r.sourceId, r]));

  return rows.map((s) => {
    const http = conditional.get(s.id);
    const run = latest.get(s.id);
    const done = finished.get(s.id);
    const a = stats.get(s.id);
    const silent = isSilent(
      a && { first: a.first, last: a.last, maxGapMs: a.max_gap },
      now.getTime(),
    );
    return {
      id: s.id,
      name: s.name,
      kind: s.kind,
      cadence: s.cadence,
      enabled: s.enabled,
      config: publicConfig(s.kind, s.config),
      lastRun: run
        ? {
            startedAt: run.startedAt.toISOString(),
            finishedAt: run.finishedAt?.toISOString() ?? null,
            status: run.status,
            nFetched: run.nFetched,
            nNew: run.nNew,
            error: run.error,
            note: run.note,
          }
        : null,
      new24h: a?.new_24h ?? 0,
      lastNewAt: a ? new Date(a.last).toISOString() : null,
      notModifiedRatio: http?.sent ? http.notModified / http.sent : null,
      status:
        !s.enabled || !done
          ? null
          : done.status === "error"
            ? ("error" as const)
            : silent
              ? ("silent" as const)
              : ("healthy" as const),
    };
  });
}
