/**
 * `weights fit`: reads the owner's labels and the recorded selection probabilities, fits new score weights offline and prints
 * how they compare with the current ones on days they were not trained on. Reads only; it never changes the live weights.
 *
 * Pairs (mo-hinh-de-xuat.html, "Learning w from feedback"): within one snapshot, 👍 > unrated (or cleared) > 👎. The IPW weight of
 * a pair comes from p̂_ij of that snapshot: `meta.learning` (exact, version 2) or else `meta.learningReplay` (estimated by
 * `learning backfill`). Snapshots with neither (version 1 data measured the probability of being notified, not of being in the
 * feed) are left out and counted.
 */
import {
  type AccuracyByKind,
  accuracyByKind,
  type FitPair,
  fitWeights,
  leaveOneDayOut,
  type PairKind,
  pairIpw,
  vectorToWeights,
  type Weights,
  weightsToVector,
} from "@radard/core";
import { type Database, feedSnapshots } from "@radard/db";
import { and, asc, eq, sql } from "drizzle-orm";
import { snapshotDay } from "./learning-backfill.ts";

/**
 * An estimated snapshot is used only when replaying `select` picked at least this share of the real items: below it, the rebuilt
 * inputs are too far from the real ones (events drifted since) for p̂_ij to mean anything.
 */
export const MIN_REPLAY_HIT_RATIO = 0.8;

interface PairSource {
  /** `a:b` (a < b) → p̂_ij. */
  pij: Map<string, number>;
  estimated: boolean;
  /** Share of the real items the replay picked (estimated data only). */
  hitRatio: number | null;
}

function pairSourceOf(meta: Record<string, unknown>): PairSource | null {
  const pick = (v: unknown): { pairs: { a: number; b: number; p: number }[] } | null =>
    v && typeof v === "object" && Array.isArray((v as { pairs?: unknown }).pairs)
      ? (v as { pairs: { a: number; b: number; p: number }[] })
      : null;
  const live = meta.learning as { version?: number } | undefined;
  const exact = live?.version === 2 ? pick(live) : null;
  const est = pick(meta.learningReplay);
  const src = exact ?? est;
  if (!src) return null;
  const replay = meta.learningReplay as { replayHits?: number; feedItems?: number } | undefined;
  return {
    pij: new Map(src.pairs.map((p) => [`${Math.min(p.a, p.b)}:${Math.max(p.a, p.b)}`, p.p])),
    estimated: exact === null,
    hitRatio:
      exact === null && replay?.feedItems ? (replay.replayHits ?? 0) / replay.feedItems : null,
  };
}

export interface FitData {
  pairs: FitPair[];
  days: number;
  /** Snapshots used with exact p̂_ij, with estimated p̂_ij, and skipped (no version 2 data at all). */
  exactSnapshots: number;
  estimatedSnapshots: number;
  /** Estimated snapshots left out because the replay was too far from the real list (`MIN_REPLAY_HIT_RATIO`). */
  poorEstimateSnapshots: number;
  skippedSnapshots: number;
  /** Pairs left out because one of the two items has no L (owner decision 10/12/2026: the fit needs all 7 features). */
  skippedNoL: number;
  labels: { like: number; dislike: number };
}

const LEVEL: Record<string, number> = { like: 2, clear: 1, none: 1, dislike: 0 };
const KIND: Record<string, PairKind> = {
  "2,0": "like>dislike",
  "2,1": "like>none",
  "1,0": "none>dislike",
};

type FitRow = {
  snapshot_id: number;
  event_id: number;
  kind: string | null;
  r: number;
  p: number;
  c: number;
  a: number;
  f: number;
  u: number;
  l: number | null;
  n: number;
};

/** Features x = N·(R, P, C, A, F, U, L) of one item, in `WEIGHT_KEYS` order (the caller checked L is not null). */
const featuresOf = (it: FitRow) =>
  [it.r, it.p, it.c, it.a, it.f, it.u, it.l ?? 0].map((x) => Number(x) * Number(it.n));

/** Ordered pairs of one snapshot; a pair with an item that has no L is skipped and counted. */
function pairsOfSnapshot(
  items: readonly FitRow[],
  day: string,
  pij: ReadonlyMap<string, number>,
): { pairs: FitPair[]; skippedNoL: number } {
  const pairs: FitPair[] = [];
  let skippedNoL = 0;
  for (const i of items) {
    for (const j of items) {
      const li = LEVEL[i.kind ?? "none"] ?? 1;
      const lj = LEVEL[j.kind ?? "none"] ?? 1;
      const kind = li > lj ? KIND[`${li},${lj}`] : undefined;
      if (!kind) continue;
      if (i.l === null || j.l === null) {
        skippedNoL++;
        continue;
      }
      const a = Math.min(Number(i.event_id), Number(j.event_id));
      const b = Math.max(Number(i.event_id), Number(j.event_id));
      pairs.push({
        day,
        kind,
        better: featuresOf(i),
        worse: featuresOf(j),
        ipw: pairIpw(pij.get(`${a}:${b}`)),
      });
    }
  }
  return { pairs, skippedNoL };
}

export async function loadFitData(db: Database, profileId: number): Promise<FitData> {
  const snaps = await db
    .select()
    .from(feedSnapshots)
    .where(and(eq(feedSnapshots.profileId, profileId), eq(feedSnapshots.status, "ready")))
    .orderBy(asc(feedSnapshots.periodEnd));
  const rows = await db.execute<FitRow>(sql`
    select fi.snapshot_id, fi.event_id, l.kind, fi.r, fi.p, fi.c, fi.a, fi.f, fi.u, fi.l, fi.n
    from feed_items fi
    left join (
      select distinct on (fi2.id) fi2.id as item_id, f.kind
      from feedback f
      left join deliveries d on d.id = f.delivery_id and d.profile_id = ${profileId}
      join feed_items fi2 on fi2.id = coalesce(f.feed_item_id, d.feed_item_id) and fi2.profile_id = ${profileId}
      where f.profile_id = ${profileId} and f.kind in ('like', 'dislike', 'clear')
      order by fi2.id, f.created_at desc, f.id desc
    ) l on l.item_id = fi.id
    where fi.profile_id = ${profileId}`);
  const bySnap = new Map<number, FitRow[]>();
  for (const r of rows as unknown as FitRow[]) {
    const k = Number(r.snapshot_id);
    bySnap.set(k, [...(bySnap.get(k) ?? []), r]);
  }
  const pairs: FitPair[] = [];
  const dayset = new Set<string>();
  let exact = 0;
  let estimated = 0;
  let skipped = 0;
  let poor = 0;
  let skippedNoL = 0;
  const labels = { like: 0, dislike: 0 };
  for (const s of snaps) {
    const src = pairSourceOf(s.meta);
    const items = bySnap.get(s.id) ?? [];
    labels.like += items.filter((it) => it.kind === "like").length;
    labels.dislike += items.filter((it) => it.kind === "dislike").length;
    if (!src) {
      skipped++;
      continue;
    }
    if (src.hitRatio !== null && src.hitRatio < MIN_REPLAY_HIT_RATIO) {
      poor++;
      continue;
    }
    if (src.estimated) estimated++;
    else exact++;
    const day = snapshotDay(s.periodStart);
    const made = pairsOfSnapshot(items, day, src.pij);
    pairs.push(...made.pairs);
    skippedNoL += made.skippedNoL;
    if (made.pairs.length > 0) dayset.add(day);
  }
  return {
    pairs,
    days: dayset.size,
    exactSnapshots: exact,
    estimatedSnapshots: estimated,
    poorEstimateSnapshots: poor,
    skippedSnapshots: skipped,
    skippedNoL,
    labels,
  };
}

export interface FitReport {
  data: Omit<FitData, "pairs"> & { pairs: number };
  lambdas: {
    lambda: number;
    heldOut: AccuracyByKind;
    heldOutIpw: AccuracyByKind;
  }[];
  baseline: { plain: AccuracyByKind; ipw: AccuracyByKind };
  /** λ with the best held-out IPW accuracy on 👍 > 👎 plus 👍 > unrated (weighted by pair count). */
  bestLambda: number;
  weights: { current: Weights; proposed: Weights };
  /** True only when the held-out accuracy of the proposal beats the current weights on BOTH pair kinds (IPW and plain). */
  beatsCurrent: boolean;
}

const KINDS: PairKind[] = ["like>dislike", "like>none"];
const score = (a: AccuracyByKind) =>
  KINDS.reduce((s, k) => s + (a[k].accuracy || 0) * a[k].pairs, 0) /
  Math.max(
    1,
    KINDS.reduce((s, k) => s + a[k].pairs, 0),
  );

export function fitReport(
  data: FitData,
  current: Weights,
  lambdas: readonly number[],
  epsilon?: number,
): FitReport {
  const w0 = weightsToVector(current);
  const baseline = {
    plain: accuracyByKind(data.pairs, w0, false),
    ipw: accuracyByKind(data.pairs, w0, true),
  };
  const rows = lambdas.map((lambda) => {
    const opts = { lambda, ...(epsilon === undefined ? {} : { epsilon }) };
    return {
      lambda,
      heldOut: leaveOneDayOut(data.pairs, w0, opts, false),
      heldOutIpw: leaveOneDayOut(data.pairs, w0, opts, true),
    };
  });
  const first = rows[0];
  if (!first) throw new Error("fitReport needs at least one lambda");
  const best = rows.reduce((b, r) => (score(r.heldOutIpw) > score(b.heldOutIpw) ? r : b), first);
  const bestLambda = best.lambda;
  const proposed = vectorToWeights(
    fitWeights(data.pairs, w0, {
      lambda: bestLambda,
      ...(epsilon === undefined ? {} : { epsilon }),
    }),
  );
  const beats = KINDS.every(
    (k) =>
      best.heldOut[k].accuracy > baseline.plain[k].accuracy &&
      best.heldOutIpw[k].accuracy > baseline.ipw[k].accuracy,
  );
  return {
    data: { ...data, pairs: data.pairs.length },
    lambdas: rows,
    baseline,
    bestLambda,
    weights: { current, proposed },
    beatsCurrent: beats,
  };
}
