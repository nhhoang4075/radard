import { afterAll, beforeAll } from "bun:test";
import { DEFAULT_RANK_CONFIG } from "@radard/core";

/**
 * The fixtures of these suites were tuned to the 10/11/2026 starting weights (S values sit just around the 0.55
 * floor). Production weights changed on 09/12/2026 (learned by `weights fit`); the new values are asserted in
 * packages/core/test/ranking.test.ts. Each suite that depends on fixture S values calls this to pin the old
 * weights for its own run (L = 0 and L is null in these suites, so the renormalised six-weight formula gives exactly the old S) and restore the real ones afterwards (bun runs all files in one process).
 */
export const LEGACY_WEIGHTS = { R: 0.36, P: 0.225, C: 0.135, A: 0.09, F: 0.09, U: 0.1, L: 0 };

export function useLegacyWeights(): void {
  const real = { ...DEFAULT_RANK_CONFIG.weights };
  beforeAll(() => {
    Object.assign(DEFAULT_RANK_CONFIG.weights, LEGACY_WEIGHTS);
  });
  afterAll(() => {
    Object.assign(DEFAULT_RANK_CONFIG.weights, real);
  });
}
