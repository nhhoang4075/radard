/**
 * Learning data of the Gumbel top-k selection (mo-hinh-de-xuat.html, section "Two beats"): right after selecting, run
 * `select` itself 10.000 times with exactly that day's input (same config including T and floor, same
 * candidate pool) to estimate p_i of each candidate and p_ij of the pairs in the sent items; store it with
 * logP of the real list, the selection seed and the simulation seed.
 *
 * Where it is stored: `digests.meta.learning` (JSON), no new table. Reason: the data belongs to exactly one digest
 * (already has `profile_id`, a rerun key, a shared lifecycle), and is only read in weekly batches, a few KB per day.
 * A separate table is only worth it when p has to be queried per item across many days; then migrating from JSON is easy.
 *
 * The pool = the snapshot (feed) items + items that passed the gate/floor but were not selected (`not_picked`,
 * `source_cap`); items dropped by the gate, floor or `not_new` have p = 0 so are not written.
 *
 * Version 2 (decision 09/12/2026, owner): p_i and p_ij are the probability of being IN THE FEED SNAPSHOT (the list the owner
 * sees and rates on the web), and p_ij is written for every pair of snapshot items. Telegram is only a notification layer
 * on top of the snapshot (`pickNotify`, a pure function of the snapshot), so it does not need its own probability; each pool
 * entry keeps `sent` to say whether that item was notified. Version 1 (digests before this decision) measured the probability
 * of being NOTIFIED, for the notified pairs only; it is not comparable with version 2.
 * Learning by feed position (θk) is for later.
 */
import {
  deriveSimSeed,
  type NotifyRule,
  orderedListLogProb,
  pairKey,
  pickNotify,
  type RankConfig,
  type Scored,
  type Selection,
  simulateInclusion,
} from "@radard/core";
import type { RankResult } from "./rank.ts";

/** Number of Monte Carlo runs per digest (approved 10/11/2026). */
export const SIMULATION_RUNS = 10_000;

export interface SelectionLearning {
  version: 2;
  /** Seed of the real selection; re-running with this seed gives exactly the chosen set. */
  selectSeed: number;
  /** Simulation seed = deriveSimSeed(selectSeed). */
  simSeed: number;
  temperature: number;
  runs: number;
  /** ln P of the snapshot list under Plackett–Luce (approximation, see `orderedListLogProb`). */
  logP: number | null;
  /**
   * p̂_i of every item in the pool, S sorted descending: the probability of being in the snapshot. `inFeed`: the item is in
   * the real snapshot; `sent`: it was also notified (Telegram).
   */
  pool: { eventId: number; S: number; p: number; inFeed: boolean; sent: boolean }[];
  /** p̂_ij of the pairs in the snapshot (n·(n−1)/2 pairs), a < b: both items in the snapshot together. */
  pairs: { a: number; b: number; p: number }[];
  ms: number;
}

/** Strong seed (crypto), unsigned 32-bit integer. */
export function newSelectSeed(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0] ?? 0;
}

/** The events notified (sent) from one `select` result: position = order in `picked`. */
export function notifiedEventIds(selection: Selection, rule: NotifyRule): number[] {
  return pickNotify(
    selection.picked.map((p, i) => ({
      position: i + 1,
      sourceId: p.c.sourceId,
      eventId: p.event.eventId,
    })),
    rule,
  ).map((x) => x.eventId);
}

/** The notification layer of one ranking run: the caps of `config.notify`. */
export function notifyRuleOf(rank: RankResult): NotifyRule {
  return {
    maxItems: rank.config.notify.maxItems,
    maxPerSource: rank.config.notify.maxPerSource,
  };
}

/** Everything the simulation needs, so the live snapshot and the backfill share ONE code path. */
export interface LearningInput {
  selectSeed: number;
  cfg: RankConfig;
  scored: readonly Scored[];
  /** The snapshot items, in position order; `sent`: also notified. */
  feed: { eventId: number; S: number; sent: boolean }[];
  /** Pool members that passed the gate and floor but were not picked (`not_picked`, `source_cap`). */
  rest: { eventId: number; S: number }[];
}

/** Runs the simulation and assembles the learning record (version 2). */
export function learningOf(input: LearningInput): SelectionLearning {
  const started = Date.now();
  const { selectSeed: seed, cfg } = input;
  const simSeed = deriveSimSeed(seed);
  const inFeed = input.feed.map((f) => ({ ...f, inFeed: true }));
  const rest = input.rest.map((r) => ({ ...r, inFeed: false, sent: false }));
  const members = [...inFeed, ...rest];
  // `chosen` is left at its default (every picked item): p is the probability of being in the snapshot.
  const sim = simulateInclusion(input.scored, cfg, {
    runs: SIMULATION_RUNS,
    seed: simSeed,
    focusEventIds: members.map((m) => m.eventId),
  });
  const ids = inFeed.map((s) => s.eventId);
  const pairs: SelectionLearning["pairs"] = [];
  for (const [x, a] of ids.entries()) {
    for (const b of ids.slice(x + 1)) {
      pairs.push({ a: Math.min(a, b), b: Math.max(a, b), p: sim.pairProb.get(pairKey(a, b)) ?? 0 });
    }
  }
  return {
    version: 2,
    selectSeed: seed,
    simSeed,
    temperature: cfg.temperature,
    runs: sim.runs,
    logP: orderedListLogProb(
      members.map((m) => m.S),
      inFeed.map((_, i) => i),
      cfg.temperature,
    ),
    pool: members
      .map((m) => ({ ...m, p: sim.selectionProb.get(m.eventId) ?? 0 }))
      .sort((a, b) => b.S - a.S),
    pairs,
    ms: Date.now() - started,
  };
}

/** Null when the selection is deterministic (T = 0, no seed) or the snapshot is empty. */
export function computeSelectionLearning(rank: RankResult): SelectionLearning | null {
  const seed = rank.selectSeed;
  const cfg = rank.selectConfig;
  if (seed === null || !(cfg.temperature > 0) || rank.picked.length === 0) return null;
  const sentSet = new Set(notifiedEventIds(rank, notifyRuleOf(rank)));
  return learningOf({
    selectSeed: seed,
    cfg,
    scored: rank.scored,
    feed: rank.picked.map((p) => ({
      eventId: p.event.eventId,
      S: p.S,
      sent: sentSet.has(p.event.eventId),
    })),
    rest: rank.rejected
      .filter((r) => r.reason === "not_picked" || r.reason === "source_cap")
      .map((r) => ({ eventId: r.event.eventId, S: r.S })),
  });
}
