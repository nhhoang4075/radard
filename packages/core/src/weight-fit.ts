/**
 * Offline fit of the score weights w (mo-hinh-de-xuat.html, "Learning w from feedback"): within one day, a liked item
 * should score higher than an unrated one, and an unrated one higher than a disliked one. Each pair of different levels is
 * an example "i beats j" with P(i beats j) = σ(w·(x_i − x_j) / scale). The push of one pair on w is
 *
 *   (1 − σ) × pair-type weight × min(1 / p̂_ij, cap) × Δx
 *
 * (IPW: p̂_ij is the probability that both items were in the list together; the cap is `DEFAULT_WEIGHT_CAP`).
 * Pure functions, no I/O: the CLI (`weights fit`) loads the pairs and prints the report; nothing here changes the live weights.
 *
 * Implementation choices NOT fixed by the spec (reported in the CLI output, to be confirmed by the owner):
 * - `scale` (default 0.05): the temperature of the pair model. Score gaps between two items of a day are of the order of
 *   0.05, so σ of the raw gap would sit at 0.5 and learn nothing useful.
 * - The anchor is a quadratic pull towards w₀ (strength λ), the step is plain gradient ascent with a fixed rate and step count.
 * - After every step w is projected onto { w_k ≥ ε, Σ w_k = 1 } (decision 09/12/2026, owner): the sum keeps S on the 0–1
 *   scale that the floor, the temperature T and the MMR penalty are tuned to; ε keeps every component from being switched off or inverted.
 */
import { DEFAULT_WEIGHT_CAP } from "./selection-sim.ts";

export const WEIGHT_KEYS = ["R", "P", "C", "A", "F", "U", "L"] as const;
export type WeightKey = (typeof WEIGHT_KEYS)[number];
export type Weights = Record<WeightKey, number>;

/** Pair levels, better first: like > unrated (or cleared) > dislike. */
export type PairKind = "like>dislike" | "like>none" | "none>dislike";

/** Pair-type weights (approved 10/11/2026): not learned from click rates, so the habit of clicking does not come back in. */
export const PAIR_TYPE_WEIGHT: Readonly<Record<PairKind, number>> = {
  "like>dislike": 1.0,
  "like>none": 0.3,
  "none>dislike": 0.3,
};

/** One training example: the features x = N·(R, P, C, A, F, U, L) of the better and the worse item, in `WEIGHT_KEYS` order. */
export interface FitPair {
  /** Day of the snapshot: the unit that leave-one-day-out holds out. */
  day: string;
  kind: PairKind;
  better: readonly number[];
  worse: readonly number[];
  /** 1 / p̂_ij clipped at the cap (`pairIpw`). */
  ipw: number;
}

export interface FitOptions {
  /** Anchor strength towards w₀: 0 = no anchor. */
  lambda: number;
  /** Lower bound of every weight (default 0.02). */
  epsilon?: number;
  /** Temperature of the pair model (default 0.05). */
  scale?: number;
  /** Gradient steps (default 400) and step size (default 0.005). */
  steps?: number;
  rate?: number;
  /** Multiply each pair by its IPW weight (default true). */
  useIpw?: boolean;
}

export const DEFAULT_EPSILON = 0.02;

/** IPW weight of a pair: min(1 / p̂_ij, cap); a pair never seen in the simulation (p̂ = 0) gets exactly the cap. */
export function pairIpw(pij: number | undefined, cap = DEFAULT_WEIGHT_CAP): number {
  return pij !== undefined && pij > 0 ? Math.min(1 / pij, cap) : cap;
}

export function weightsToVector(w: Weights): number[] {
  return WEIGHT_KEYS.map((k) => w[k]);
}

export function vectorToWeights(v: readonly number[]): Weights {
  const out = {} as Weights;
  for (const [i, k] of WEIGHT_KEYS.entries()) out[k] = v[i] ?? 0;
  return out;
}

/** Projects w onto { w_k ≥ ε, Σ w_k = 1 } by alternating the two constraints (converges in a few rounds for 7 weights). */
export function projectWeights(w: readonly number[], epsilon = DEFAULT_EPSILON): number[] {
  let v = [...w];
  for (let round = 0; round < 50; round++) {
    v = v.map((x) => Math.max(x, epsilon));
    const sum = v.reduce((a, b) => a + b, 0);
    v = v.map((x) => x / sum);
    if (v.every((x) => x >= epsilon - 1e-12)) break;
  }
  return v;
}

const dot = (a: readonly number[], b: readonly number[]) =>
  a.reduce((s, x, i) => s + x * (b[i] ?? 0), 0);

/** Fits w on `pairs`, anchored to `w0`. With no pairs it returns w₀ unchanged (projected). */
export function fitWeights(
  pairs: readonly FitPair[],
  w0: readonly number[],
  opts: FitOptions,
): number[] {
  const eps = opts.epsilon ?? DEFAULT_EPSILON;
  const scale = opts.scale ?? 0.05;
  const steps = opts.steps ?? 400;
  const rate = opts.rate ?? 0.005;
  const useIpw = opts.useIpw ?? true;
  let w = projectWeights(w0, eps);
  if (pairs.length === 0) return w;
  const dim = w0.length;
  const d = pairs.map((p) => p.better.map((x, i) => x - (p.worse[i] ?? 0)));
  const wt = pairs.map((p) => PAIR_TYPE_WEIGHT[p.kind] * (useIpw ? p.ipw : 1));
  const total = wt.reduce((a, b) => a + b, 0);
  if (!(total > 0)) return w;
  for (let s = 0; s < steps; s++) {
    const g = new Array<number>(dim).fill(0);
    for (const [k, dk] of d.entries()) {
      const sigma = 1 / (1 + Math.exp(-dot(dk, w) / scale));
      const push = ((1 - sigma) * (wt[k] ?? 0)) / total / scale;
      for (let i = 0; i < dim; i++) g[i] = (g[i] ?? 0) + (dk[i] ?? 0) * push;
    }
    w = projectWeights(
      w.map((x, i) => x + rate * ((g[i] ?? 0) - opts.lambda * (x - (w0[i] ?? 0)))),
      eps,
    );
  }
  return w;
}

/** Fraction of pairs (weighted by IPW when `ipw`) that `w` orders correctly; ties count half. NaN with no pairs. */
export function weightedPairAccuracy(
  pairs: readonly FitPair[],
  w: readonly number[],
  ipw: boolean,
): number {
  let ok = 0;
  let tot = 0;
  for (const p of pairs) {
    const wt = ipw ? p.ipw : 1;
    const a = dot(p.better, w);
    const b = dot(p.worse, w);
    ok += wt * (a > b ? 1 : a === b ? 0.5 : 0);
    tot += wt;
  }
  return tot > 0 ? ok / tot : Number.NaN;
}

export type AccuracyByKind = Record<PairKind, { accuracy: number; pairs: number }>;

/** Accuracy of one fixed w per pair kind (the baseline, or the weights fitted on all days: in-sample). */
export function accuracyByKind(
  pairs: readonly FitPair[],
  w: readonly number[],
  ipw: boolean,
): AccuracyByKind {
  const out = {} as AccuracyByKind;
  for (const kind of Object.keys(PAIR_TYPE_WEIGHT) as PairKind[]) {
    const of = pairs.filter((p) => p.kind === kind);
    out[kind] = { accuracy: weightedPairAccuracy(of, w, ipw), pairs: of.length };
  }
  return out;
}

/**
 * Leave-one-day-out: for each day fit on the other days, then score that day's pairs; the accuracy per pair kind
 * pools the held-out pairs of all days (so it measures weights on days they never saw).
 */
export function leaveOneDayOut(
  pairs: readonly FitPair[],
  w0: readonly number[],
  opts: FitOptions,
  ipwEval: boolean,
): AccuracyByKind {
  const days = [...new Set(pairs.map((p) => p.day))].sort();
  const num: Record<PairKind, number> = { "like>dislike": 0, "like>none": 0, "none>dislike": 0 };
  const den: Record<PairKind, number> = { "like>dislike": 0, "like>none": 0, "none>dislike": 0 };
  const count: Record<PairKind, number> = { "like>dislike": 0, "like>none": 0, "none>dislike": 0 };
  for (const day of days) {
    const train = pairs.filter((p) => p.day !== day);
    const test = pairs.filter((p) => p.day === day);
    const w = fitWeights(train, w0, opts);
    for (const kind of Object.keys(num) as PairKind[]) {
      const of = test.filter((p) => p.kind === kind);
      if (of.length === 0) continue;
      const weight = of.reduce((s, p) => s + (ipwEval ? p.ipw : 1), 0);
      num[kind] += weightedPairAccuracy(of, w, ipwEval) * weight;
      den[kind] += weight;
      count[kind] += of.length;
    }
  }
  const out = {} as AccuracyByKind;
  for (const kind of Object.keys(num) as PairKind[]) {
    out[kind] = {
      accuracy: den[kind] > 0 ? num[kind] / den[kind] : Number.NaN,
      pairs: count[kind],
    };
  }
  return out;
}
