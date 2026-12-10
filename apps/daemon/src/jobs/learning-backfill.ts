/**
 * Estimates the learning data (p_i, p_ij of the whole feed snapshot, version 2) for snapshots built before it was recorded
 * (decision 09/12/2026, owner). The original inputs of `select` are gone, so they are rebuilt from what stayed:
 *
 *   - the candidate pool of that window (`candidate_pool`: S and the components of every candidate that passed the gate);
 *   - the CURRENT centroid of each event (`events.centroid`): the MMR penalty depends on centroid similarity, and an event
 *     that gained articles since then has drifted, so this is the one approximation;
 *   - the config and the seed saved with the snapshot (`feed_snapshots.config`, `select_seed`).
 *
 * The result goes to `meta.learningReplay`, never to `meta.learning`, and carries `estimated: true` plus two quality checks:
 * whether replaying `select` with the saved seed gives exactly the real list, and how many real items it picked. A snapshot
 * that already has `meta.learning` version 2 is left alone (its numbers are exact, not estimated).
 */
import { mulberry32, type RankConfig, type RankEvent, type Scored, select } from "@radard/core";
import { candidatePool, type Database, events, feedItems, feedSnapshots } from "@radard/db";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { learningOf, type SelectionLearning } from "./selection-learning.ts";

export interface LearningReplay extends Omit<SelectionLearning, "version"> {
  version: 2;
  /** Always true: rebuilt after the fact, not recorded when the snapshot was built. */
  estimated: true;
  /** Replaying `select` with the saved seed gave exactly the real list, in the same order. */
  replayExact: boolean;
  /** How many of the real snapshot items the replay also picked. */
  replayHits: number;
  /** Items in the real snapshot. */
  feedItems: number;
  /** Σ p_i over the pool: should be close to the number of picked items. */
  sumP: number;
}

export interface BackfillRow {
  snapshotId: number;
  day: string;
  status: "estimated" | "skipped";
  reason?: string;
  replayExact?: boolean;
  replayHits?: number;
  feedItems?: number;
  sumP?: number;
  pairs?: number;
  ms?: number;
}

export interface BackfillOptions {
  profileId: number;
  /** Write `meta.learningReplay`; without it the command only reports what it would write. */
  apply: boolean;
  /** Recompute snapshots that already have `meta.learningReplay`. */
  force?: boolean;
  /** Only this snapshot (id). */
  snapshotId?: number;
}

/** 07:00 VN window label (`YYYY-MM-DD`) of a snapshot, from its period start. */
export function snapshotDay(periodStart: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(periodStart);
}

function poolConfig(config: Record<string, unknown>, feedFloor: number | null): RankConfig {
  const c = config as unknown as RankConfig & { priors: Record<string, number> };
  const priors = new Map(Object.entries(c.priors ?? {}).map(([k, v]) => [Number(k), v] as const));
  return {
    ...c,
    priors,
    maxItems: c.feedMaxItems,
    maxPerSource: c.feedMaxPerSource,
    floorS: feedFloor ?? c.floorS,
  };
}

/** Estimates the learning record of one snapshot; null (with a reason) when its inputs are not there. */
export async function estimateSnapshotLearning(
  db: Database,
  snapshot: typeof feedSnapshots.$inferSelect,
): Promise<{ replay: LearningReplay } | { skip: string }> {
  const cfg = poolConfig(snapshot.config, snapshot.feedFloor);
  if (!(cfg.temperature > 0)) return { skip: "temperature = 0 (deterministic selection)" };
  const items = await db
    .select({
      eventId: feedItems.eventId,
      notifyPosition: feedItems.notifyPosition,
      score: feedItems.score,
    })
    .from(feedItems)
    .where(and(eq(feedItems.snapshotId, snapshot.id), eq(feedItems.profileId, snapshot.profileId)))
    .orderBy(asc(feedItems.position));
  if (items.length === 0) return { skip: "snapshot has no items" };
  const rows = await db
    .select()
    .from(candidatePool)
    .where(
      and(
        eq(candidatePool.profileId, snapshot.profileId),
        eq(candidatePool.periodEnd, snapshot.periodEnd),
      ),
    );
  if (rows.length === 0) return { skip: "no candidate pool recorded for this window" };
  const evRows = await db
    .select({
      id: events.id,
      title: events.title,
      firstSeenAt: events.firstSeenAt,
      centroid: events.centroid,
    })
    .from(events)
    .where(
      inArray(
        events.id,
        rows.map((r) => r.eventId),
      ),
    );
  const evById = new Map(evRows.map((e) => [e.id, e]));
  const scored: Scored[] = [];
  for (const r of rows) {
    const e = evById.get(r.eventId);
    if (!e) continue;
    const event: RankEvent = {
      eventId: e.id,
      title: e.title,
      firstSeenAt: e.firstSeenAt,
      centroid: e.centroid,
      docs: [],
    };
    scored.push({
      event,
      S: r.score,
      c: {
        R: r.r,
        P: r.p,
        C: r.c,
        A: r.a,
        F: r.f,
        U: r.u ?? 0,
        L: r.l ?? null,
        N: r.n,
        topicId: null,
        sourceId: r.sourceId,
        documentId: null,
      },
    });
  }
  // The real input order is the order the database returned the events in (not recorded); `select` sorts by S with a stable
  // sort, so the order only matters between equal scores. Event id ascending is the best guess of the original order.
  scored.sort((a, b) => a.event.eventId - b.event.eventId);
  const feedIds = items.map((i) => i.eventId);
  const missing = feedIds.filter((id) => !scored.some((s) => s.event.eventId === id));
  if (missing.length > 0)
    return { skip: `${missing.length} snapshot item(s) not in the candidate pool` };

  // Quality check 1: the saved seed on the rebuilt inputs should give the real list.
  const replay = select(scored, cfg, undefined, mulberry32(snapshot.selectSeed));
  const replayIds = replay.picked.map((p) => p.event.eventId);
  const replayExact =
    replayIds.length === feedIds.length && replayIds.every((id, i) => id === feedIds[i]);
  const replayHits = feedIds.filter((id) => replayIds.includes(id)).length;

  const feedSet = new Set(feedIds);
  const sForFeed = new Map(scored.map((s) => [s.event.eventId, s.S]));
  const rec = learningOf({
    selectSeed: snapshot.selectSeed,
    cfg,
    scored,
    feed: items.map((i) => ({
      eventId: i.eventId,
      S: sForFeed.get(i.eventId) ?? i.score,
      sent: i.notifyPosition !== null,
    })),
    rest: rows
      .filter(
        (r) =>
          !feedSet.has(r.eventId) &&
          (r.rejectReason === "not_picked" || r.rejectReason === "source_cap"),
      )
      .map((r) => ({ eventId: r.eventId, S: r.score })),
  });
  return {
    replay: {
      ...rec,
      estimated: true,
      replayExact,
      replayHits,
      feedItems: feedIds.length,
      sumP: rec.pool.reduce((s, x) => s + x.p, 0),
    },
  };
}

export async function backfillLearning(
  db: Database,
  opts: BackfillOptions,
): Promise<BackfillRow[]> {
  const snaps = await db
    .select()
    .from(feedSnapshots)
    .where(
      and(
        eq(feedSnapshots.profileId, opts.profileId),
        eq(feedSnapshots.status, "ready"),
        ...(opts.snapshotId === undefined ? [] : [eq(feedSnapshots.id, opts.snapshotId)]),
      ),
    )
    .orderBy(asc(feedSnapshots.periodEnd));
  const out: BackfillRow[] = [];
  for (const s of snaps) {
    const base = { snapshotId: s.id, day: snapshotDay(s.periodStart) };
    const live = s.meta.learning as { version?: number } | undefined;
    if (live?.version === 2) {
      out.push({ ...base, status: "skipped", reason: "already has exact version 2 data" });
      continue;
    }
    if (s.meta.learningReplay && !opts.force) {
      out.push({ ...base, status: "skipped", reason: "already estimated (use --force to redo)" });
      continue;
    }
    const started = Date.now();
    const est = await estimateSnapshotLearning(db, s);
    if ("skip" in est) {
      out.push({ ...base, status: "skipped", reason: est.skip });
      continue;
    }
    if (opts.apply) {
      await db
        .update(feedSnapshots)
        .set({
          // The JSON goes in as text and is cast on the server: a string parameter typed as jsonb would be sent as a JSON string
          // scalar, and `object || scalar` makes an array instead of merging the key.
          meta: sql`${feedSnapshots.meta} || jsonb_build_object('learningReplay', (${JSON.stringify(est.replay)}::text)::jsonb)`,
        })
        .where(and(eq(feedSnapshots.id, s.id), eq(feedSnapshots.profileId, s.profileId)));
    }
    out.push({
      ...base,
      status: "estimated",
      replayExact: est.replay.replayExact,
      replayHits: est.replay.replayHits,
      feedItems: est.replay.feedItems,
      sumP: Number(est.replay.sumP.toFixed(2)),
      pairs: est.replay.pairs.length,
      ms: Date.now() - started,
    });
  }
  return out;
}
