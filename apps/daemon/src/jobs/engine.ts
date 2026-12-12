/**
 * Numbers of the Engine page (docs/engine-api.md): the path of one digest, whose window is the 24 hours ending at
 * 07:00 Vietnam time of a date. Strictly read-only. A value the system did not record is `null`, never estimated.
 *
 * `collect` and `llm` are system-wide; `rank`, `digest` and `feedback` belong to the profile.
 */
import { type Database, digests, feedbackStates, feedItems, feedSnapshots } from "@radard/db";
import { and, desc, eq, sql } from "drizzle-orm";
import type { RankingInfo } from "./feed.ts";

const DAY_MS = 86_400_000;
const VN_OFFSET_MS = 7 * 3_600_000;
const END_HOUR_VN = 7;
const MAX_DATES = 30;
const MAX_ERROR = 200;

const vnDay = (d: Date) => new Date(d.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);
const endOf = (date: string) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + END_HOUR_VN * 3_600_000 - VN_OFFSET_MS);
const clip = (s: string | null) => (s === null ? null : s.slice(0, MAX_ERROR));
/** Raw queries return timestamps as text. */
const iso = (v: string | Date | null) => (v === null ? null : new Date(v).toISOString());

export async function readEngine(
  db: Database,
  q: { profileId: number; date?: string | undefined; now: Date; knowledgeEnabled?: boolean },
) {
  const ready = await db
    .select({ periodEnd: feedSnapshots.periodEnd })
    .from(feedSnapshots)
    .where(and(eq(feedSnapshots.profileId, q.profileId), eq(feedSnapshots.status, "ready")))
    .orderBy(desc(feedSnapshots.periodEnd))
    .limit(MAX_DATES);
  const dates = [...new Set(ready.map((r) => vnDay(r.periodEnd)))];

  // Without any snapshot, fall back to the last window that has already ended.
  const date = q.date ?? dates[0] ?? vnDay(new Date(q.now.getTime() - END_HOUR_VN * 3_600_000));
  const end = endOf(date);
  const start = new Date(end.getTime() - DAY_MS);
  const from = start.toISOString();
  const to = end.toISOString();

  const [sourceRows, linkedRows, processRows, snapshotRows, digestRows] = await Promise.all([
    // One lateral per source, so each uses fetch_runs (source_id, started_at).
    db.execute<{
      name: string;
      kind: string;
      enabled: boolean;
      cadence: string;
      runs: number;
      failed_runs: number;
      fetched: number;
      new: number;
      last_run_at: string | null;
      last_status: string | null;
      last_error: string | null;
    }>(sql`
      select s.name, s.kind, s.enabled, s.cadence, a.runs, a.failed_runs, a.fetched, a.new,
        l.started_at as last_run_at, l.status as last_status, l.error as last_error
      from sources s
      cross join lateral (
        select count(*)::int as runs, count(*) filter (where r.status = 'error')::int as failed_runs,
          coalesce(sum(r.n_fetched), 0)::int as fetched, coalesce(sum(r.n_new), 0)::int as new
        from fetch_runs r
        where r.source_id = s.id and r.started_at >= ${from} and r.started_at < ${to}
      ) a
      left join lateral (
        select r.started_at, r.status, r.error from fetch_runs r
        where r.source_id = s.id and r.started_at >= ${from} and r.started_at < ${to}
        order by r.started_at desc, r.id desc limit 1
      ) l on true
      order by s.id`),
    // linked_pages has no index on fetched_at: this one is a sequential scan.
    db.execute<{ status: string; n: number }>(sql`
      select status, count(*)::int as n from linked_pages
      where fetched_at >= ${from} and fetched_at < ${to}
      group by status`),
    db.execute<{
      documents: number;
      events: number;
      url: number;
      vector: number;
      decision: number;
    }>(sql`
      select count(*)::int as documents, count(distinct ed.event_id)::int as events,
        count(*) filter (where ed.reason = 'url')::int as url,
        count(*) filter (where ed.reason = 'vector')::int as vector,
        count(*) filter (where ed.reason = 'decision')::int as decision
      from documents d
      left join event_documents ed on ed.document_id = d.id
      where d.fetched_at >= ${from} and d.fetched_at < ${to}`),
    db
      .select()
      .from(feedSnapshots)
      .where(
        and(
          eq(feedSnapshots.profileId, q.profileId),
          eq(feedSnapshots.periodEnd, end),
          eq(feedSnapshots.status, "ready"),
        ),
      ),
    // A profile with several Telegram recipients has one digest each: the newest one is shown.
    db
      .select()
      .from(digests)
      .where(
        and(
          eq(digests.profileId, q.profileId),
          eq(digests.periodEnd, end),
          eq(digests.channel, "telegram"),
        ),
      )
      .orderBy(desc(digests.id))
      .limit(1),
  ]);
  const snapshot = snapshotRows[0];
  const digest = digestRows[0];

  let sent = 0;
  if (digest) {
    const [row] = await db.execute<{ n: number }>(sql`
      select count(*)::int as n from deliveries where digest_id = ${digest.id} and kind = 'event'`);
    sent = row?.n ?? 0;
  }

  const feedback = { up: 0, down: 0 };
  if (snapshot) {
    const items = await db
      .select({ id: feedItems.id })
      .from(feedItems)
      .where(and(eq(feedItems.profileId, q.profileId), eq(feedItems.snapshotId, snapshot.id)));
    const states = await feedbackStates(
      db,
      q.profileId,
      items.map((i) => i.id),
    );
    for (const s of states.values()) {
      if (s === "like") feedback.up++;
      else if (s === "dislike") feedback.down++;
    }
  }

  // Events of this digest's candidate pool that have an L score; without a snapshot nothing was ranked.
  let taste: { scored: number } | null = null;
  if (snapshot) {
    const [row] = await db.execute<{ n: number }>(sql`
      select count(distinct s.event_id)::int as n from candidate_pool p
      join event_llm_scores s on s.profile_id = p.profile_id and s.event_id = p.event_id
      where p.profile_id = ${q.profileId} and p.period_end = ${to}`);
    taste = { scored: row?.n ?? 0 };
  }

  // Extraction runs after the digest, so its writes for this date fall in the 24 hours AFTER the window.
  const [knowledgeRow] = await db.execute<{ mentions: number; entities: number }>(sql`
    with done as (
      select event_id, n_mentions from knowledge_extractions
      where at >= ${to} and at < ${new Date(end.getTime() + DAY_MS).toISOString()}
    )
    select coalesce(sum(n_mentions), 0)::int as mentions,
      (select count(distinct m.entity_id)::int from mentions m where m.event_id in (select event_id from done)) as entities
    from done`);

  // The window, plus the time spent building the snapshot and sending the digest.
  const llmTo = digest?.sentAt && digest.sentAt > end ? digest.sentAt.toISOString() : null;
  const llmRows = await db.execute<{
    task: string;
    calls: number;
    failed: number;
    input_tokens: string;
    output_tokens: string;
    cost_usd: string;
  }>(sql`
    select task, count(*)::int as calls, count(*) filter (where not ok)::int as failed,
      sum(input_tokens) as input_tokens, sum(output_tokens) as output_tokens, sum(cost_usd) as cost_usd
    from llm_calls
    where at >= ${from} and ${llmTo ? sql`at <= ${llmTo}` : sql`at < ${to}`}
    group by task
    order by task`);

  const ranking = snapshot?.meta.ranking as Partial<RankingInfo> | undefined;
  const planned = (digest?.meta.plan as { items?: unknown } | undefined)?.items;
  const linkedPages = { ok: 0, blocked: 0, skipped: 0, failed: 0 };
  for (const r of linkedRows) linkedPages[r.status as keyof typeof linkedPages] = r.n;
  const processed = processRows[0];

  return {
    date,
    period: { start: from, end: to },
    dates,
    collect: {
      sources: Array.from(sourceRows, (r) => ({
        name: r.name,
        kind: r.kind,
        enabled: r.enabled,
        cadence: r.cadence,
        runs: r.runs,
        failedRuns: r.failed_runs,
        fetched: r.fetched,
        new: r.new,
        lastRunAt: iso(r.last_run_at),
        lastStatus: r.last_status,
        lastError: clip(r.last_error),
      })),
      linkedPages,
    },
    process: {
      documents: processed?.documents ?? 0,
      events: processed?.events ?? 0,
      merged: {
        url: processed?.url ?? 0,
        vector: processed?.vector ?? 0,
        decision: processed?.decision ?? 0,
      },
    },
    rank: {
      candidates: ranking?.candidates ?? null,
      passedGate: ranking?.passedGate ?? null,
      gate: ranking?.decision?.counts ?? null,
      rejected: ranking?.rejected ?? null,
      selected: snapshot?.itemCount ?? null,
      feedFloor: snapshot?.feedFloor ?? null,
      ms: ranking?.ms ?? null,
      taste,
      // Signal refreshes are not recorded anywhere.
      signals: null,
    },
    knowledge: {
      enabled: q.knowledgeEnabled ?? false,
      mentions: knowledgeRow?.mentions ?? 0,
      entities: knowledgeRow?.entities ?? 0,
    },
    digest: digest
      ? {
          status: digest.status,
          sentAt: digest.sentAt?.toISOString() ?? null,
          planned: Array.isArray(planned) ? planned.length : null,
          sent,
          error: clip(digest.error),
        }
      : null,
    feedback,
    llm: Array.from(llmRows, (r) => ({
      task: r.task,
      calls: r.calls,
      failed: r.failed,
      inputTokens: Number(r.input_tokens),
      outputTokens: Number(r.output_tokens),
      costUsd: Number(r.cost_usd),
    })),
  };
}
