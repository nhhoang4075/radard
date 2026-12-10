/**
 * LLM taste score L (owner decision 10/12/2026) on the test DB, with a fake model (no network): the scoring job,
 * its cache, multi-profile isolation, and how `rankPeriod` stores L.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { fakeLlm } from "@radard/adapters/ai-fake";
import {
  DEFAULT_RANK_CONFIG,
  FIXED_JSON_INSTRUCTION,
  type LlmProvider,
  scoreOf,
  tastePromptVersion,
} from "@radard/core";
import {
  baselines,
  candidatePool,
  createDatabase,
  docText,
  docTopicScores,
  documents,
  eventDocuments,
  eventLlmScores,
  events,
  profile,
  runMigrations,
  sources,
} from "@radard/db";
import { sql } from "drizzle-orm";
import { recordCandidatePool } from "../src/jobs/candidate-pool.ts";
import { feedItemsOf } from "../src/jobs/feed.ts";
import { periodEndingAt, rankPeriod } from "../src/jobs/rank.ts";
import { backfillTaste, scoreEvents, setTasteText } from "../src/jobs/taste-score.ts";
import { addTopic } from "./topic-fixture.ts";

const TEST_URL = process.env.TEST_DATABASE_URL ?? "postgres://localhost:5432/radard_test";
const db = createDatabase(TEST_URL, { max: 2 });
const END = new Date("2026-10-06T02:00:00Z");
const IN = new Date("2026-10-05T12:00:00Z");
const TASTE = "Bạn chấm tin theo gu của chủ hồ sơ. Thang điểm 1 đến 5.";
let hn = 0;
let topic = 0;
let seq = 0;

/** One event with one document of the given text, topic score `score` (0,79 passes the gate). */
async function addEvent(opts: { text?: string; title?: string; score?: number } = {}) {
  const id = ++seq;
  const [d] = await db
    .insert(documents)
    .values({
      sourceId: hn,
      externalId: String(id),
      url: `https://x.com/${id}`,
      urlCanonical: `https://x.com/${id}`,
      title: opts.title ?? `story ${id}`,
      publishedAt: IN,
      contentSha256: `s${id}`,
      rawKey: `r/${id}`,
      contentType: "application/json",
    })
    .returning({ id: documents.id });
  const v = new Array(1024).fill(0);
  v[id % 1024] = 1;
  const [e] = await db
    .insert(events)
    .values({
      title: opts.title ?? `story ${id}`,
      firstSeenAt: IN,
      lastSeenAt: IN,
      centroid: v,
      embeddingModel: "m",
    })
    .returning({ id: events.id });
  const eventId = e?.id ?? 0;
  const docId = d?.id ?? 0;
  await db
    .insert(eventDocuments)
    .values({ eventId, documentId: docId, similarity: 1, reason: "seed" });
  await db
    .insert(docTopicScores)
    .values({ documentId: docId, topicId: topic, score: opts.score ?? 0.79 });
  await db.insert(docText).values({
    documentId: docId,
    text: opts.text ?? `Body of story ${id} &amp; more &#x2F; text`,
    lang: "eng",
    embedding: v,
    embeddingModel: "m",
  });
  return eventId;
}

const reply = (score: number, extra = "") =>
  `${extra}{"score": ${score}, "verdict": "thich", "cut": false, "confidence": 0.8, "reason": "ý tưởng cụ thể"}${extra}`;

/** A fake model that records every call and answers `answer(prompt)`. */
function counting(answer: (prompt: string) => string) {
  const calls: { prompt: string; system?: string; opts?: unknown }[] = [];
  const llm: LlmProvider = fakeLlm({
    reply: (prompt, system, opts) => {
      calls.push({ prompt, system, opts });
      return answer(prompt);
    },
  });
  return { llm, calls };
}

beforeAll(async () => {
  await runMigrations(TEST_URL);
});

beforeEach(async () => {
  // Identity columns restart on truncate: keep the "story N" markers equal to the event ids.
  seq = 0;
  await db.execute(
    sql`truncate sources, events, profile, topics, documents, digests, event_llm_scores restart identity cascade`,
  );
  const [s] = await db
    .insert(sources)
    .values({ kind: "hn", name: "HN", cadence: "*/15 * * * *", trustScore: 0.6 })
    .returning({ id: sources.id });
  hn = s?.id ?? 0;
  await db.insert(profile).values({ promptContext: "x", tasteText: TASTE });
  topic = await addTopic(db, "Agent", { embedText: "AI agents" });
  await db.insert(baselines).values([
    {
      metric: "relevance",
      sourceId: hn,
      topicId: topic,
      median: 0.4,
      p999: 0.8,
      n: 10_000,
      windowDays: 30,
    },
    { metric: "engagement", sourceId: hn, median: 1, p999: 7, n: 10_000, windowDays: 30 },
    { metric: "coverage", median: 0.3, p999: 2, n: 10_000, windowDays: 30 },
  ]);
});

afterAll(async () => {
  await db.$bun.close();
});

describe("scoreEvents", () => {
  test("đọc câu trả lời tốt và lưu một dòng đủ trường", async () => {
    const e = await addEvent();
    const { llm } = counting(() => reply(4));
    const got = await scoreEvents(db, llm, 1, [e]);
    expect(got.get(e)).toBe(4);
    const [row] = await db.select().from(eventLlmScores);
    expect(row).toMatchObject({
      profileId: 1,
      eventId: e,
      score: 4,
      verdict: "thich",
      empty: false,
      reason: "ý tưởng cụ thể",
      model: "fake-llm",
    });
    expect(row?.promptVersion).toBe(tastePromptVersion(TASTE));
    expect(row?.promptVersion).toMatch(/^v4\.1:[0-9a-f]{12}$/);
    expect(row?.costUsd).toBe(0);
  });

  test("câu trả lời có chữ bao quanh JSON vẫn đọc được", async () => {
    const e = await addEvent();
    const { llm } = counting(() => `Đây là kết quả: ${reply(2)} Hết.`);
    expect((await scoreEvents(db, llm, 1, [e])).get(e)).toBe(2);
  });

  test("điểm không hợp lệ thì không có dòng nào, sự kiện không có L", async () => {
    const [a, b, c, d] = [await addEvent(), await addEvent(), await addEvent(), await addEvent()];
    const bad = new Map([
      [a, reply(7)],
      [b, reply(0)],
      [c, '{"score": 3.5, "verdict": "thich"}'],
      [d, "không phải JSON"],
    ]);
    const { llm } = counting((p) => {
      for (const [id, r] of bad) if (p.includes(`story ${id}`)) return r;
      return "";
    });
    const got = await scoreEvents(db, llm, 1, [a, b, c, d]);
    expect(got.size).toBe(0);
    expect(await db.select().from(eventLlmScores)).toHaveLength(0);
  });

  test("lỗi API ở một sự kiện: sự kiện đó null, các sự kiện khác vẫn được chấm", async () => {
    const [a, b, c] = [await addEvent(), await addEvent(), await addEvent()];
    const llm = fakeLlm({
      reply: (prompt) => {
        if (prompt.includes(`story ${b}`))
          throw Object.assign(new Error("boom"), { isRetryable: false });
        return reply(5);
      },
    });
    const got = await scoreEvents(db, llm, 1, [a, b, c]);
    expect([...got.keys()].sort()).toEqual([a, c].sort());
  });

  test("lỗi tạm thời thì thử lại đúng một lần", async () => {
    const e = await addEvent();
    let n = 0;
    const llm = fakeLlm({
      reply: () => {
        if (++n === 1) throw new Error("timeout");
        return reply(3);
      },
    });
    expect((await scoreEvents(db, llm, 1, [e])).get(e)).toBe(3);
    expect(n).toBe(2);
  });

  test("lần chạy thứ hai không gọi model nữa (đọc từ bảng đệm)", async () => {
    const e = await addEvent();
    const { llm, calls } = counting(() => reply(4));
    await scoreEvents(db, llm, 1, [e]);
    expect(calls).toHaveLength(1);
    const again = await scoreEvents(db, llm, 1, [e]);
    expect(calls).toHaveLength(1);
    expect(again.get(e)).toBe(4);
  });

  test("đổi taste_text thì đổi phiên bản prompt và chấm lại", async () => {
    const e = await addEvent();
    const { llm, calls } = counting(() => reply(4));
    await scoreEvents(db, llm, 1, [e]);
    const v2 = await setTasteText(db, 1, `${TASTE} Thêm một tiêu chí.`);
    expect(v2).not.toBe(tastePromptVersion(TASTE));
    await scoreEvents(db, llm, 1, [e]);
    expect(calls).toHaveLength(2);
    expect(await db.select().from(eventLlmScores)).toHaveLength(2);
  });

  test("hồ sơ không có taste_text thì không gọi model", async () => {
    await db.update(profile).set({ tasteText: null });
    const e = await addEvent();
    const { llm, calls } = counting(() => reply(4));
    expect((await scoreEvents(db, llm, 1, [e])).size).toBe(0);
    expect(calls).toHaveLength(0);
  });

  test("hai hồ sơ không dùng chung điểm và không dùng chung taste_text", async () => {
    await db.insert(profile).values({ id: 2, promptContext: "y", tasteText: "Gu khác hẳn." });
    const e = await addEvent();
    const { llm, calls } = counting(() => reply(5));
    await scoreEvents(db, llm, 1, [e]);
    const second = await scoreEvents(db, llm, 2, [e]);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.system).toStartWith(TASTE);
    expect(calls[1]?.system).toStartWith("Gu khác hẳn.");
    expect(second.get(e)).toBe(5);
    const rows = await db.select().from(eventLlmScores);
    expect(rows.map((r) => r.profileId).sort()).toEqual([1, 2]);
    expect(new Set(rows.map((r) => r.promptVersion)).size).toBe(2);
  });

  test("prompt: có tiêu đề, nguồn, độ dài, nội dung đã giải mã; không có điểm số; tham số gọi đúng", async () => {
    const long = `${"a".repeat(2500)} &amp; &#x2F;`;
    const e = await addEvent({ title: "Tiêu đề thử", text: long });
    const { llm, calls } = counting(() => reply(4));
    await scoreEvents(db, llm, 1, [e]);
    const c = calls[0];
    expect(c?.system).toBe(`${TASTE}\n\n${FIXED_JSON_INSTRUCTION}`);
    expect(c?.prompt).toStartWith(
      `<tin>\nNguồn: HN\nTiêu đề: Tiêu đề thử\nĐộ dài nội dung gốc: ${long.length} ký tự\nNội dung (cắt):\n${"a".repeat(1800)}\n</tin>`,
    );
    expect(c?.prompt.length).toBeLessThan(2100);
    expect(c?.opts).toEqual({ thinking: false, temperature: 0, maxOutputTokens: 800 });
    // The judge sees content only.
    expect(c?.prompt).not.toMatch(/điểm|score|\bS\b|\bR\b|\bP\b|points|stars/i);
  });

  test("giải mã &#x2F; và &amp; trong nội dung cắt", async () => {
    const e = await addEvent({ text: "https:&#x2F;&#x2F;a.com?x=1&amp;y=2" });
    const { llm, calls } = counting(() => reply(3));
    await scoreEvents(db, llm, 1, [e]);
    expect(calls[0]?.prompt).toContain("https://a.com?x=1&y=2");
  });
});

describe("rankPeriod với L", () => {
  test("L lưu vào candidate_pool và feed_items; S có w_L·L", async () => {
    const e1 = await addEvent();
    const e2 = await addEvent();
    const { llm } = counting((p) => reply(p.includes(`story ${e1}`) ? 5 : 1));
    const rank = await rankPeriod(db, periodEndingAt(END), { profileId: 1, tasteLlm: llm });
    const byId = new Map(rank.scored.map((s) => [s.event.eventId, s]));
    expect(byId.get(e1)?.c.L).toBe(1);
    expect(byId.get(e2)?.c.L).toBe(0);
    for (const s of byId.values()) expect(s.S).toBeCloseTo(scoreOf(s.c, DEFAULT_RANK_CONFIG), 12);
    const w = DEFAULT_RANK_CONFIG.weights;
    expect((byId.get(e1)?.S ?? 0) - (byId.get(e2)?.S ?? 0)).toBeCloseTo(w.L, 9);

    await recordCandidatePool(db, 1, rank);
    const pool = await db.select().from(candidatePool);
    expect(new Map(pool.map((r) => [r.eventId, r.l]))).toEqual(
      new Map([
        [e1, 1],
        [e2, 0],
      ]),
    );
    const drafts = feedItemsOf(rank, 1);
    // The L = 0 event falls under the floor, so only the L = 1 event is in the snapshot.
    expect(drafts.map((d) => [d.eventId, d.l])).toEqual([[e1, 1]]);
  });

  test("không có model: L null ở mọi nơi và S là công thức sáu hệ số chia lại", async () => {
    const e = await addEvent();
    const rank = await rankPeriod(db, periodEndingAt(END), { profileId: 1 });
    const s = rank.scored.find((x) => x.event.eventId === e);
    const c = s?.c;
    if (!c) throw new Error("thiếu sự kiện");
    expect(c.L).toBeNull();
    const w = DEFAULT_RANK_CONFIG.weights;
    const six = w.R * c.R + w.P * c.P + w.C * c.C + w.A * c.A + w.F * c.F + w.U * c.U;
    expect(s?.S).toBeCloseTo((c.N * six) / (1 - w.L), 12);
    await recordCandidatePool(db, 1, rank);
    expect((await db.select().from(candidatePool))[0]?.l).toBeNull();
    expect(await db.select().from(eventLlmScores)).toHaveLength(0);
  });

  test("hồ sơ không có taste_text: có model cũng không gọi, L null", async () => {
    await db.update(profile).set({ tasteText: null });
    await addEvent();
    const { llm, calls } = counting(() => reply(5));
    const rank = await rankPeriod(db, periodEndingAt(END), { profileId: 1, tasteLlm: llm });
    expect(calls).toHaveLength(0);
    expect(rank.scored.every((s) => s.c.L === null)).toBe(true);
  });

  test("lỗi model ở một sự kiện: sự kiện đó L null, S vẫn tính, cổng không đổi", async () => {
    const e1 = await addEvent();
    const e2 = await addEvent();
    const llm = fakeLlm({
      reply: (p) => {
        if (p.includes(`story ${e2}`)) throw Object.assign(new Error("x"), { isRetryable: false });
        return reply(5);
      },
    });
    const withL = await rankPeriod(db, periodEndingAt(END), { profileId: 1, tasteLlm: llm });
    const without = await rankPeriod(db, periodEndingAt(END), { profileId: 1 });
    expect(withL.scored.find((s) => s.event.eventId === e1)?.c.L).toBe(1);
    expect(withL.scored.find((s) => s.event.eventId === e2)?.c.L).toBeNull();
    expect(withL.passedGate).toBe(without.passedGate);
  });
});

describe("backfillTaste (taste score)", () => {
  test("chạy khô: chỉ đếm, không gọi model, không ghi gì", async () => {
    await addEvent();
    const rank = await rankPeriod(db, periodEndingAt(END), { profileId: 1 });
    await recordCandidatePool(db, 1, rank);
    const { llm, calls } = counting(() => reply(4));
    // Dry run is given a model on purpose: it must not use it.
    const r = await backfillTaste(db, llm, 1, 3650, false);
    expect(r).toMatchObject({ events: 1, cached: 0, uncached: 1, calls: 1, scored: 0 });
    expect(calls).toHaveLength(0);
    expect(await db.select().from(eventLlmScores)).toHaveLength(0);
    expect((await db.select().from(candidatePool))[0]?.l).toBeNull();
  });

  test("--apply: chấm, lưu và điền l cho candidate_pool", async () => {
    await addEvent();
    const rank = await rankPeriod(db, periodEndingAt(END), { profileId: 1 });
    await recordCandidatePool(db, 1, rank);
    const { llm, calls } = counting(() => reply(5));
    const r = await backfillTaste(db, llm, 1, 3650, true);
    expect(r).toMatchObject({ scored: 1, updatedPool: 1 });
    expect(calls).toHaveLength(1);
    expect((await db.select().from(candidatePool))[0]?.l).toBe(1);
  });
});

describe("CLI taste", () => {
  async function cli(...args: string[]) {
    const proc = Bun.spawn(["bun", "src/cli.ts", ...args], {
      cwd: `${import.meta.dir}/..`,
      env: { ...process.env, DATABASE_URL: TEST_URL, AI_GATEWAY_API_KEY: "" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [out, err] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
    ]);
    return { out, err, code: await proc.exited };
  }

  test("taste score chạy khô: in số liệu, không gọi model, không ghi gì", async () => {
    await addEvent();
    const rank = await rankPeriod(db, periodEndingAt(END), { profileId: 1 });
    await recordCandidatePool(db, 1, rank);
    const r = await cli("taste", "score", "--profile=1", "--days=3650");
    expect(r.code).toBe(0);
    expect(r.out).toContain("1 sự kiện");
    expect(r.out).toContain("chưa gọi model");
    expect(await db.select().from(eventLlmScores)).toHaveLength(0);
    expect((await db.select().from(candidatePool))[0]?.l).toBeNull();
  });

  test("taste set từ file (từ chối file rỗng) và taste show", async () => {
    const file = `${import.meta.dir}/.tmp-taste.txt`;
    await Bun.write(file, "   \n");
    const empty = await cli("taste", "set", "--profile=1", `--file=${file}`);
    expect(empty.code).toBe(1);
    await Bun.write(file, "Gu mới của chủ hồ sơ.\n");
    const ok = await cli("taste", "set", "--profile=1", `--file=${file}`);
    await Bun.file(file).delete();
    expect(ok.code).toBe(0);
    expect(ok.out).toContain(tastePromptVersion("Gu mới của chủ hồ sơ."));
    const shown = await cli("taste", "show", "--profile=1");
    expect(shown.out).toContain("Gu mới của chủ hồ sơ.");
  });
});
