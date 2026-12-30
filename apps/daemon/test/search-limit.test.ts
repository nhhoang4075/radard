/**
 * Spend limits of the multi-user app against a real database: the per-profile daily counter (`takeQuota`), the search
 * route (burst limiter, daily cap of semantic searches, ceiling for all profiles), the profile recorded on `llm_calls`, and
 * the member chat budget.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { runWithUsageProfile } from "@radard/core";
import {
  createDatabase,
  dbUsageSink,
  llmCalls,
  profile,
  runMigrations,
  takeQuota,
  userBudgetExhausted,
  userSpendToday,
} from "@radard/db";
import { sql } from "drizzle-orm";
import { Hono } from "hono";
import type { SessionEnv } from "../src/web/middleware/session.ts";
import { createRateLimiter } from "../src/web/rate-limit.ts";
import { searchRoute } from "../src/web/routes/search.ts";

const TEST_URL =
  process.env.TEST_DATABASE_URL ?? "postgres://localhost:5432/radard_test_search_limit";
const db = createDatabase(TEST_URL, { max: 4 });
const NOW = new Date("2026-12-10T05:00:00Z"); // 12:00 on 2026-12-10 in Vietnam
const NEXT_DAY = new Date("2026-12-10T18:00:00Z"); // 01:00 on 2026-12-11 in Vietnam

beforeAll(async () => {
  await runMigrations(TEST_URL);
});
afterAll(async () => {
  await db.$bun.close();
});
beforeEach(async () => {
  await db.execute(sql`truncate profile, llm_calls, profile_quota restart identity cascade`);
  await db.insert(profile).values([
    { id: 1, promptContext: "A" },
    { id: 2, promptContext: "B" },
  ]);
});

describe("takeQuota", () => {
  test("allows up to the limit, then refuses, per profile and per day", async () => {
    const take = (profileId: number, now = NOW) =>
      takeQuota(db, { profileId, kind: "k", limit: 2, now });
    expect((await take(1)).allowed).toBe(true);
    expect((await take(1)).allowed).toBe(true);
    const third = await take(1);
    expect(third).toEqual({ allowed: false, used: 2, limit: 2 });
    expect((await take(2)).allowed).toBe(true); // another profile has its own counter
    expect((await take(1, NEXT_DAY)).allowed).toBe(true); // a new Vietnam day starts again
  });

  test("never lets parallel requests pass the limit", async () => {
    const results = await Promise.all(
      Array.from({ length: 12 }, () =>
        takeQuota(db, { profileId: 1, kind: "k", limit: 5, now: NOW }),
      ),
    );
    expect(results.filter((r) => r.allowed)).toHaveLength(5);
  });

  test("a limit of zero refuses everything", async () => {
    expect((await takeQuota(db, { profileId: 1, kind: "k", limit: 0, now: NOW })).allowed).toBe(
      false,
    );
  });
});

describe("rate limiter", () => {
  test("refuses past the maximum inside the window and frees up after it", () => {
    let t = 0;
    const limiter = createRateLimiter({ max: 2, windowMs: 1000, now: () => t });
    expect(limiter.hit(1).ok).toBe(true);
    expect(limiter.hit(1).ok).toBe(true);
    const refused = limiter.hit(1);
    expect(refused.ok).toBe(false);
    expect(refused.ok === false && refused.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(limiter.hit(2).ok).toBe(true); // keyed by profile
    t = 1001;
    expect(limiter.hit(1).ok).toBe(true);
  });
});

describe("GET /api/search", () => {
  const appFor = (
    o: {
      profileId?: number;
      dailyLimit?: number;
      burst?: number;
      userDailyBudgetUsd?: number;
      isOwner?: boolean;
    } = {},
  ) => {
    let embeds = 0;
    const embedder = {
      provider: "fake",
      model: "fake",
      dimensions: 1024,
      embed: async (texts: string[]) => {
        embeds++;
        return texts.map(() => new Array<number>(1024).fill(0.1));
      },
    };
    const app = new Hono<SessionEnv>()
      .use("*", async (c, next) => {
        c.set("profileId", o.profileId ?? 1);
        c.set("isOwner", o.isOwner ?? false);
        await next();
      })
      .route(
        "/",
        searchRoute({
          db,
          embedder,
          now: () => NOW,
          ...(o.dailyLimit === undefined ? {} : { dailyLimit: o.dailyLimit }),
          ...(o.burst === undefined ? {} : { burstPerMinute: o.burst }),
          ...(o.userDailyBudgetUsd === undefined
            ? {}
            : { userDailyBudgetUsd: o.userDailyBudgetUsd }),
        }),
      );
    return { app, embeds: () => embeds };
  };
  const get = async (app: Hono<SessionEnv>) => {
    const res = await app.request("/?q=quantization");
    return { res, body: (await res.json()) as Record<string, unknown> };
  };

  test("everyone gets semantic search, an owner included in the same daily cap", async () => {
    const { app, embeds } = appFor({ dailyLimit: 2, isOwner: true });
    expect((await get(app)).body).toMatchObject({ semantic: true, limited: false });
    expect((await get(app)).body).toMatchObject({ semantic: true, limited: false });
    expect(embeds()).toBe(2);
    // The cap is used up: the answer still arrives, by keywords only, and nothing more is embedded.
    const over = await get(app);
    expect(over.res.status).toBe(200);
    expect(over.body).toMatchObject({ semantic: false, limited: true });
    expect(embeds()).toBe(2);
  });

  test("each profile has its own daily cap", async () => {
    const a = appFor({ profileId: 1, dailyLimit: 1 });
    const b = appFor({ profileId: 2, dailyLimit: 1 });
    await get(a.app);
    expect((await get(a.app)).body.limited).toBe(true);
    expect((await get(b.app)).body.semantic).toBe(true);
  });

  test("past the burst limit it answers 429 with Retry-After and spends no quota", async () => {
    const { app, embeds } = appFor({ burst: 2, dailyLimit: 100 });
    await get(app);
    await get(app);
    const { res, body } = await get(app);
    expect(res.status).toBe(429);
    expect(body.error).toBe("rate_limited");
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThanOrEqual(1);
    expect(embeds()).toBe(2);
    const [row] = await db.execute<{ count: number }>(
      sql`select count from profile_quota where profile_id = 1`,
    );
    expect(row?.count).toBe(2);
  });

  test("when all profiles together reached the spend ceiling, search is keyword-only", async () => {
    await db.insert(llmCalls).values({
      task: "agent_chat",
      provider: "p",
      model: "m",
      inputTokens: 1,
      outputTokens: 1,
      reasoningTokens: 0,
      costUsd: 3,
      latencyMs: 1,
      ok: true,
      profileId: 2,
      at: NOW,
    });
    const { app, embeds } = appFor({ userDailyBudgetUsd: 3 });
    expect((await get(app)).body).toMatchObject({ semantic: false, limited: true });
    expect(embeds()).toBe(0);
  });
});

describe("llm_calls.profile_id", () => {
  const event = {
    task: "agent_chat",
    provider: "p",
    model: "m",
    inputTokens: 1,
    outputTokens: 1,
    reasoningTokens: 0,
    costUsd: 0.25,
    latencyMs: 1,
    ok: true,
  };

  test("records the profile of the running work, and nothing for shared work", async () => {
    const sink = dbUsageSink(db);
    await runWithUsageProfile(2, () => sink(event));
    await sink(event);
    await runWithUsageProfile(2, () => runWithUsageProfile(null, () => sink(event)));
    const rows = await db.execute<{ profile_id: number | null }>(
      sql`select profile_id from llm_calls order by id`,
    );
    expect(rows.map((r) => r.profile_id)).toEqual([2, null, null]);
  });

  test("the user spend ceiling counts only interactive work done for profiles, on the Vietnam day", async () => {
    const at = (d: string) => new Date(d);
    const base = { ...event, latencyMs: 1 };
    await db.insert(llmCalls).values([
      { ...base, profileId: 1, costUsd: 1, at: at("2026-12-10T03:00:00Z") },
      { ...base, profileId: 2, costUsd: 1.5, at: at("2026-12-10T04:00:00Z") },
      { ...base, profileId: null, costUsd: 9, at: at("2026-12-10T04:00:00Z") }, // shared work
      { ...base, task: "taste_score", profileId: 1, costUsd: 9, at: at("2026-12-10T04:00:00Z") }, // scheduled per-profile work
      { ...base, profileId: 1, costUsd: 7, at: at("2026-12-09T10:00:00Z") }, // the day before (17:00 in Vietnam)
    ]);
    expect(await userSpendToday(db, NOW)).toBeCloseTo(2.5, 6);
    expect(await userBudgetExhausted(db, 2.5, NOW)).toBe(true);
    expect(await userBudgetExhausted(db, 2.6, NOW)).toBe(false);
  });
});
