import { describe, expect, test } from "bun:test";
import {
  accuracyByKind,
  DEFAULT_EPSILON,
  type FitPair,
  fitWeights,
  leaveOneDayOut,
  pairIpw,
  projectWeights,
} from "../src/index.ts";

const W0 = [0.36, 0.225, 0.135, 0.09, 0.09, 0.1];
const sum = (v: readonly number[]) => v.reduce((a, b) => a + b, 0);

/** Pairs where the better item is higher only in P (index 1): the fit must move weight onto P. */
function pairsFavouringP(days: number, perDay = 6): FitPair[] {
  const out: FitPair[] = [];
  for (let d = 0; d < days; d++) {
    for (let k = 0; k < perDay; k++) {
      const base = [0.8, 0.3, 0.2, 0.5, 0.5, 0.7];
      out.push({
        day: `2026-12-${String(d + 1).padStart(2, "0")}`,
        kind: "like>dislike",
        better: base.map((x, i) => (i === 1 ? x + 0.4 : x)),
        worse: base,
        ipw: 1,
      });
    }
  }
  return out;
}

describe("projectWeights", () => {
  test("tổng bằng 1 và mọi trọng số ≥ ε", () => {
    const w = projectWeights([0.9, -0.3, 0.2, 0.1, 0.0, 0.05]);
    expect(sum(w)).toBeCloseTo(1, 9);
    expect(Math.min(...w)).toBeGreaterThanOrEqual(DEFAULT_EPSILON - 1e-9);
  });

  test("đã hợp lệ thì giữ nguyên", () => {
    const w = projectWeights(W0);
    for (const [i, x] of W0.entries()) expect(w[i]).toBeCloseTo(x, 9);
  });
});

describe("pairIpw", () => {
  test("1/p, cắt ở trần 20; p = 0 hoặc thiếu thì đúng trần", () => {
    expect(pairIpw(0.5)).toBe(2);
    expect(pairIpw(0.01)).toBe(20);
    expect(pairIpw(0)).toBe(20);
    expect(pairIpw(undefined)).toBe(20);
    expect(pairIpw(0.01, 5)).toBe(5);
  });
});

describe("fitWeights", () => {
  test("không có cặp: trả về w₀", () => {
    const w = fitWeights([], W0, { lambda: 1 });
    for (const [i, x] of W0.entries()) expect(w[i]).toBeCloseTo(x, 9);
  });

  test("cặp chỉ hơn ở P: trọng số P tăng, vẫn tổng 1 và ≥ ε", () => {
    const w = fitWeights(pairsFavouringP(10), W0, { lambda: 0.5 });
    expect(w[1] ?? 0).toBeGreaterThan(W0[1] ?? 0);
    expect(sum(w)).toBeCloseTo(1, 9);
    expect(Math.min(...w)).toBeGreaterThanOrEqual(DEFAULT_EPSILON - 1e-9);
  });

  test("neo mạnh giữ w gần w₀ hơn neo yếu", () => {
    const pairs = pairsFavouringP(10);
    const weak = fitWeights(pairs, W0, { lambda: 0.1 });
    const strong = fitWeights(pairs, W0, { lambda: 50 });
    const dist = (w: number[]) => Math.hypot(...w.map((x, i) => x - (W0[i] ?? 0)));
    expect(dist(strong)).toBeLessThan(dist(weak));
  });

  test("cặp ngược chiều (tin tệ hơn cao hơn ở P) kéo P xuống, không bao giờ dưới ε", () => {
    const flipped = pairsFavouringP(10).map((p) => ({ ...p, better: p.worse, worse: p.better }));
    const w = fitWeights(flipped, W0, { lambda: 0.1, steps: 2000 });
    expect(w[1] ?? 1).toBeLessThan(W0[1] ?? 0);
    expect(Math.min(...w)).toBeGreaterThanOrEqual(DEFAULT_EPSILON - 1e-9);
  });

  test("IPW: cặp có p nhỏ (trọng số lớn) lấn át cặp có p lớn", () => {
    const common = pairsFavouringP(4, 3);
    // Opposite pairs from the same days with a small weight must lose against heavy favouring ones.
    const heavy = common.map((p) => ({ ...p, ipw: 20 }));
    const light = common.map((p) => ({ ...p, better: p.worse, worse: p.better, ipw: 1 }));
    const w = fitWeights([...heavy, ...light], W0, { lambda: 0.1, steps: 800 });
    expect(w[1] ?? 0).toBeGreaterThan(W0[1] ?? 0);
    const flat = fitWeights([...heavy, ...light], W0, { lambda: 0.1, steps: 800, useIpw: false });
    expect(w[1] ?? 0).toBeGreaterThan(flat[1] ?? 0);
  });
});

describe("leaveOneDayOut", () => {
  test("dữ liệu có cấu trúc: học trên các ngày khác xếp đúng ngày bỏ ra hơn w₀", () => {
    const pairs = pairsFavouringP(6);
    // Make w₀ wrong on purpose: almost no weight on P.
    const bad = projectWeights([0.5, 0.02, 0.2, 0.1, 0.1, 0.08]);
    const base = accuracyByKind(pairs, bad, false);
    const cv = leaveOneDayOut(pairs, bad, { lambda: 0.1, steps: 800 }, false);
    expect(cv["like>dislike"].pairs).toBe(pairs.length);
    expect(cv["like>dislike"].accuracy).toBeGreaterThanOrEqual(base["like>dislike"].accuracy);
  });

  test("hai ngày: mỗi ngày chỉ được chấm bằng w học từ ngày còn lại", () => {
    const pairs = pairsFavouringP(2, 4);
    const cv = leaveOneDayOut(pairs, W0, { lambda: 1 }, true);
    expect(cv["like>dislike"].pairs).toBe(8);
    expect(cv["like>none"].pairs).toBe(0);
    expect(Number.isNaN(cv["like>none"].accuracy)).toBe(true);
  });
});
