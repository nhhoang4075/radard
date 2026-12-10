import { describe, expect, test } from "bun:test";
import {
  baselineOf,
  blendBaseline,
  components,
  DEFAULT_RANK_CONFIG,
  mmrPenalty,
  needsDecision,
  normalize,
  percentileCont,
  type RankConfig,
  type RankEvent,
  type Scored,
  scoreOf,
  select,
} from "../src/ranking.ts";

describe("percentileCont", () => {
  test("giống percentile_cont của Postgres: nội suy tuyến tính theo vị trí (n − 1) × p", () => {
    // select percentile_cont(p) within group (order by x) from unnest('{1,2,3,4,10}'::float[]) x
    //   p = 0.5 → 3 · p = 0.999 → 9.976 · p = 0.25 → 2
    const xs = [1, 2, 3, 4, 10];
    expect(percentileCont(xs, 0.5)).toBe(3);
    expect(percentileCont(xs, 0.25)).toBe(2);
    expect(percentileCont(xs, 0.999)).toBeCloseTo(9.976, 9);
    expect(percentileCont([7], 0.999)).toBe(7);
    expect(percentileCont([], 0.5)).toBeNaN();
  });

  test("baselineOf tự sắp mảng", () => {
    expect(baselineOf([10, 1, 3, 2, 4])).toEqual({
      median: 3,
      p999: percentileCont([1, 2, 3, 4, 10], 0.999),
      n: 5,
    });
  });
});

describe("blendBaseline", () => {
  const global = { median: 0.4, p999: 0.8, n: 16_000 };
  test("nguồn chưa có dữ liệu dùng hẳn mặt bằng chung", () => {
    expect(blendBaseline(undefined, global)).toEqual(global);
    expect(blendBaseline({ median: 0.9, p999: 1, n: 0 }, global)).toMatchObject({
      median: 0.4,
      p999: 0.8,
    });
  });
  test("w = n / (n + 1000): 1.000 mẫu thì mỗi bên một nửa", () => {
    const b = blendBaseline({ median: 0.6, p999: 1.0, n: 1000 }, global);
    expect(b.median).toBeCloseTo(0.5, 12);
    expect(b.p999).toBeCloseTo(0.9, 12);
  });
  test("số thật xep-hang.html: GitHub releases n = 91 → w ≈ 0,083", () => {
    const b = blendBaseline({ median: 1, p999: 1, n: 91 }, { median: 0, p999: 0, n: 1 });
    expect(b.median).toBeCloseTo(91 / 1091, 12);
  });
});

describe("normalize", () => {
  const b = { median: 1.099, p999: 7.04, n: 9093 };
  test("ví dụ xep-hang.html: 306 điểm, 201 bình luận → P ≈ 0,83; 11 điểm, 3 bình luận → ≈ 0,25", () => {
    expect(normalize(Math.log1p(306 + 0.5 * 201), b)).toBeCloseTo(0.826, 2);
    expect(normalize(Math.log1p(11 + 0.5 * 3), b)).toBeCloseTo(0.251, 2);
  });
  test("dưới trung vị thì 0, trên mốc 0,1% thì 1", () => {
    expect(normalize(0.5, b)).toBe(0);
    expect(normalize(100, b)).toBe(1);
  });
  test("mặt bằng phẳng (mọi giá trị bằng nhau) không chia cho 0", () => {
    expect(normalize(2, { median: 1, p999: 1, n: 3 })).toBe(1);
    expect(normalize(1, { median: 1, p999: 1, n: 3 })).toBe(0);
  });
});

const cfg: RankConfig = {
  ...DEFAULT_RANK_CONFIG,
  temperature: 0, // deterministic oracle; Gumbel selection has its own tests
  priors: new Map([
    [1, 0.6],
    [2, 0.6],
    [3, 0.8],
  ]),
};
const flat = { median: 0, p999: 1, n: 10_000 };
const base = {
  relevance: () => flat,
  engagement: () => ({ median: 1.099, p999: 7.04, n: 9093 }),
  coverage: () => ({ median: Math.log(2), p999: 2.5, n: 5000 }),
};
const start = new Date("2026-10-05T02:00:00Z");

function ev(
  id: number,
  docs: RankEvent["docs"],
  firstSeenAt = new Date("2026-10-05T10:00:00Z"),
): RankEvent {
  return { eventId: id, title: `e${id}`, firstSeenAt, centroid: [1, 0], docs };
}
const doc = (
  documentId: number,
  sourceId: number,
  url: string,
  score: number,
  engagement: number | null = null,
) => ({
  documentId,
  sourceId,
  urlCanonical: url,
  topicScores: new Map([[7, score]]),
  engagement,
});

describe("components", () => {
  test("R lấy cặp (tài liệu, chủ đề) cao nhất và ghi lại chủ đề, nguồn của nó", () => {
    const e = ev(1, [
      {
        ...doc(1, 1, "a", 0.5),
        topicScores: new Map([
          [7, 0.5],
          [8, 0.9],
        ]),
      },
      doc(2, 2, "b", 0.7),
    ]);
    const c = components(e, base, cfg, start, new Set());
    expect([c.R, c.topicId, c.sourceId]).toEqual([0.9, 8, 1]);
  });

  test("P cộng dồn lượt đăng lại cùng nguồn; không nguồn nào có tín hiệu thì 0,3", () => {
    const one = components(ev(1, [doc(1, 1, "a", 0.8, 300)]), base, cfg, start, new Set());
    const reposts = components(
      ev(1, [doc(1, 1, "a", 0.8, 150), doc(2, 1, "a", 0.8, 150)]),
      base,
      cfg,
      start,
      new Set(),
    );
    expect(reposts.P).toBeCloseTo(one.P, 12);
    expect(components(ev(1, [doc(1, 2, "a", 0.8)]), base, cfg, start, new Set()).P).toBe(0.3);
  });

  test("P = lớn nhất theo nguồn: nguồn không đo được góp 0,3, nên được nhắc ít điểm không bị phạt", () => {
    const p = (docs: RankEvent["docs"]) => components(ev(1, docs), base, cfg, start, new Set()).P;
    const lowHn = doc(1, 1, "a", 0.8, 2); // 2 points: below the median → 0
    const paper = doc(2, 2, "b", 0.8); // source with no signal
    expect(p([lowHn])).toBe(0);
    expect(p([paper, lowHn])).toBe(0.3);
    expect(p([paper, doc(3, 1, "a", 0.8, 300)])).toBeCloseTo(
      (Math.log1p(300) - 1.099) / (7.04 - 1.099),
      12,
    );
    // Document from a source with signals whose signal was not fetched yet: treated as unknown → neutral.
    expect(p([doc(4, 1, "a", 0.8, null)])).toBe(0.3);
  });

  test("C đếm URL khác nhau, không đếm lượt đăng lại; nguồn thứ hai được thưởng", () => {
    const reposts = components(
      ev(1, [doc(1, 1, "a", 0.8), doc(2, 1, "a", 0.8), doc(3, 1, "a", 0.8)]),
      base,
      cfg,
      start,
      new Set(),
    );
    expect(reposts.C).toBe(0); // 1 URL = median (ln 2) → 0
    const two = components(
      ev(1, [doc(1, 1, "a", 0.8), doc(2, 2, "b", 0.8)]),
      base,
      cfg,
      start,
      new Set(),
    );
    expect(two.C).toBeCloseTo((Math.log(3) + 0.5 - Math.log(2)) / (2.5 - Math.log(2)), 12);
  });

  test("A là uy tín cao nhất trong các nguồn; F = 0,6 khi sự kiện bắt đầu trước khoảng digest", () => {
    const c = components(
      ev(1, [doc(1, 1, "a", 0.8), doc(2, 3, "b", 0.8)], new Date("2026-10-01T00:00:00Z")),
      base,
      cfg,
      start,
      new Set(),
    );
    expect([c.A, c.F]).toEqual([0.8, 0.6]);
  });

  test("N: chưa gửi 1; gửi rồi mà có 1/3 URL mới 0,5 + 0,5/3; gửi rồi không có gì mới 0", () => {
    const e = ev(1, [doc(1, 1, "a", 0.8), doc(2, 1, "b", 0.8), doc(3, 1, "c", 0.8)]);
    expect(components(e, base, cfg, start, new Set()).N).toBe(1);
    expect(components(e, base, cfg, start, new Set(["a", "b"])).N).toBeCloseTo(0.5 + 0.5 / 3, 12);
    expect(components(e, base, cfg, start, new Set(["a", "b", "c"])).N).toBe(0);
  });

  test("N: tài liệu mới nhưng cùng URL đã gửi (HN đăng lại bài arXiv) không phải tin mới", () => {
    const e = ev(1, [
      doc(1, 1, "arxiv/x", 0.8),
      doc(2, 2, "arxiv/x", 0.8),
      doc(3, 2, "arxiv/x", 0.8),
    ]);
    expect(components(e, base, cfg, start, new Set(["arxiv/x"])).N).toBe(0);
  });

  test("hệ số mặc định theo quyết định 10/12/2026 (thêm L), tổng bằng 1 và mỗi hệ số ≥ 0,02", () => {
    expect(DEFAULT_RANK_CONFIG.weights).toEqual({
      R: 0.28,
      P: 0.156,
      C: 0.123,
      A: 0.094,
      F: 0.02,
      U: 0.127,
      L: 0.2,
    });
    const w = DEFAULT_RANK_CONFIG.weights;
    for (const v of Object.values(w)) expect(v).toBeGreaterThanOrEqual(0.02);
    expect(w.R + w.P + w.C + w.A + w.F + w.U + w.L).toBeCloseTo(1, 12);
  });

  test("tham số gom cụm gu: τ = 1,4, trần 6, tối thiểu 3, nửa đời 60 ngày, bỏ < 0,1", () => {
    expect(DEFAULT_RANK_CONFIG.interest).toEqual({
      distanceThreshold: 1.4,
      maxClusters: 6,
      minMembers: 3,
      halfLifeDays: 60,
      dropBelowWeight: 0.1,
      nameCarryMinCosine: 0.8,
    });
  });

  test("S khi có L: L = 1 hơn L = 0 đúng w_L·N", () => {
    const c = { R: 1, P: 0.5, C: 0, A: 0.6, F: 1, U: 0.4, N: 0.8, topicId: 1, sourceId: 1 };
    const hi = scoreOf({ ...c, L: 1, documentId: null }, cfg);
    const lo = scoreOf({ ...c, L: 0, documentId: null }, cfg);
    expect(hi - lo).toBeCloseTo(cfg.weights.L * 0.8, 12);
    const w = cfg.weights;
    expect(lo).toBeCloseTo(0.8 * (w.R + 0.5 * w.P + 0.6 * w.A + w.F + 0.4 * w.U), 12);
  });

  test("S khi L = null: sáu hệ số cũ chia lại cho (1 − w_L), không bịa L trung tính", () => {
    const c = { R: 1, P: 0.5, C: 0, A: 0.6, F: 1, U: 0.4, N: 1, topicId: 1, sourceId: 1 };
    const w = cfg.weights;
    const six = w.R + 0.5 * w.P + 0.6 * w.A + w.F + 0.4 * w.U;
    expect(scoreOf({ ...c, L: null, documentId: null }, cfg)).toBeCloseTo(six / (1 - w.L), 12);
    expect(scoreOf({ ...c, L: null, N: 0, documentId: null }, cfg)).toBe(0);
  });

  test("components lấy L từ bảng tra theo eventId; không có thì null", () => {
    const e = ev(7, [doc(1, 1, "a", 0.8)]);
    expect(components(e, base, cfg, start, new Set()).L).toBeNull();
    expect(components(e, base, cfg, start, new Set(), [], new Map([[7, 0.75]])).L).toBe(0.75);
    expect(components(e, base, cfg, start, new Set(), [], new Map([[8, 1]])).L).toBeNull();
  });

  test("U = 0 khi không có cụm; U = interestScore của vector tài liệu khi có cụm active", () => {
    const e = ev(1, [{ ...doc(1, 1, "a", 0.8), vector: [1, 0] }]);
    expect(components(e, base, cfg, start, new Set()).U).toBe(0);
    const active = {
      status: "active" as const,
      name: null,
      center: [1, 0],
      importance: 3,
      medoid: "x",
      memberIds: ["x"],
    };
    expect(components(e, base, cfg, start, new Set(), [active]).U).toBeCloseTo(1, 12);
    const pending = { ...active, status: "pending" as const };
    expect(components(e, base, cfg, start, new Set(), [pending]).U).toBe(0);
    const noVec = ev(2, [doc(2, 1, "b", 0.8)]);
    expect(components(noVec, base, cfg, start, new Set(), [active]).U).toBe(0);
  });
});

/** Candidates with preset scores, to test that the selection algorithm matches the example in xep-hang.html. */
function cand(id: number, S: number, sourceId = 1, R = 0.9): Scored {
  return {
    event: ev(id, []),
    c: { R, P: 0, C: 0, A: 0, F: 0, U: 0, L: null, N: 1, topicId: 1, sourceId, documentId: null },
    S,
  };
}

describe("select", () => {
  test("phạt trùng: cặp Nvidia giống 0,901 → 0,3 × 0,51 ≈ 0,15", () => {
    expect(mmrPenalty(0.901, cfg.mmr)).toBeCloseTo(0.153, 3);
    expect(mmrPenalty(0.84, cfg.mmr)).toBe(0);
    expect(mmrPenalty(0.99, cfg.mmr)).toBe(0.3);
  });

  test("ví dụ tab 06: A 0,80 · B 0,78 (giống A 0,901) · C 0,72 · D 0,70 → thứ tự chọn A, C, D, B", () => {
    const sims: Record<string, number> = {
      "1-2": 0.901,
      "1-3": 0.7,
      "1-4": 0.66,
      "3-4": 0.74,
      "2-3": 0.5,
      "2-4": 0.5,
    };
    const sim = (a: RankEvent, b: RankEvent) => {
      const [x, y] = [a.eventId, b.eventId].sort();
      return sims[`${x}-${y}`] ?? 0;
    };
    const all = [cand(1, 0.8), cand(2, 0.78), cand(3, 0.72), cand(4, 0.7)];
    const loose = { ...cfg, floorS: 0, maxPerSource: 7 };
    // 3 slots left: B (2nd by S) is pushed out for duplicating A; C and D take its place.
    const three = select(all, { ...loose, maxItems: 3 }, sim);
    expect(three.picked.map((p) => p.event.eventId)).toEqual([1, 3, 4]);
    // With a 4th slot left, B still gets in, last, after its 0,153 penalty.
    const four = select(all, { ...loose, maxItems: 4 }, sim);
    expect(four.picked).toHaveLength(4);
    expect(four.picked.find((p) => p.event.eventId === 2)?.penalty).toBeCloseTo(0.153, 3);
    // Send order by score after penalty: B is not right after A.
    expect(four.picked.map((p) => p.event.eventId)).toEqual([1, 3, 4, 2]);
  });

  test("ví dụ hạn mức: 7 HN + 1 arXiv + 1 releases; giữ chỗ + tối đa 3/nguồn → 5 tin", () => {
    const hn = [0.8, 0.77, 0.74, 0.71, 0.68, 0.65, 0.62].map((S, i) => cand(i + 1, S, 1));
    const r = select(
      [...hn, cand(20, 0.61, 2), cand(30, 0.63, 3)],
      { ...cfg, maxPerSource: 3 },
      () => 0,
    );
    expect(r.picked.map((p) => p.event.eventId).sort((a, b) => a - b)).toEqual([1, 2, 3, 20, 30]);
    expect(r.rejected.filter((x) => x.reason === "source_cap")).toHaveLength(4);
    const five = select(
      [...hn, cand(20, 0.61, 2), cand(30, 0.63, 3)],
      { ...cfg, maxPerSource: 5 },
      () => 0,
    );
    expect(five.picked).toHaveLength(7);
  });

  test("cổng R, sàn S, tin đã gửi không có gì mới bị loại kèm lý do", () => {
    const notNew = cand(3, 0.9);
    notNew.c.N = 0;
    const r = select([cand(1, 0.9, 1, 0.5), cand(2, 0.5), notNew], cfg, () => 0);
    expect(r.picked).toHaveLength(0);
    expect(r.rejected.map((x) => x.reason).sort()).toEqual(["floor", "gate", "not_new"]);
  });

  test("cổng theo model quyết định: câu trả lời thay luật R; không hỏi thì vẫn R ≥ gateR", () => {
    const asked = (id: number, R: number, gate: boolean) => ({ ...cand(id, 0.9, 1, R), gate });
    const r = select(
      [asked(1, 0.55, true), asked(2, 0.65, false), cand(3, 0.9, 1, 0.65), cand(4, 0.9, 1, 0.55)],
      { ...cfg, maxPerSource: 7 },
      () => 0,
    );
    expect(r.picked.map((p) => p.event.eventId).sort()).toEqual([1, 3]);
    const reasons = Object.fromEntries(r.rejected.map((x) => [x.event.eventId, x.reason]));
    expect(reasons).toEqual({ 2: "decision_reject", 4: "gate" });
    expect([0.49, 0.5, 0.69, 0.7].map((R) => needsDecision(R, cfg))).toEqual([
      false,
      true,
      true,
      false,
    ]);
  });
});
