/**
 * Dashboard API (docs/stats-api.md): views filled by `refreshStats` from rows written straight into the DB, then read
 * through GET /api/stats. The views use the database clock, so the data is dated relative to the real now.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  baselines,
  candidatePool,
  createDatabase,
  docTopicScores,
  documents,
  EMBED_DIMENSIONS,
  entities,
  eventDocuments,
  events,
  llmCalls,
  mentions,
  profile,
  profileTopics,
  runMigrations,
  sources,
  topics,
} from "@radard/db";
import { testUtils } from "better-auth/plugins";
import { eq, sql } from "drizzle-orm";
import { bucketsOf, refreshStats } from "../src/jobs/stats.ts";
import { createWebApp } from "../src/web/app.ts";
import { createAuth } from "../src/web/auth.ts";

const TEST_URL = process.env.TEST_DATABASE_URL ?? "postgres://localhost:5432/radard_test_stats";
const db = createDatabase(TEST_URL, { max: 4 });
const OWNER = "chu.du.an@example.com";
const auth = createAuth({
  db,
  config: {
    secret: "khoa-thu-nghiem-0123456789-0123456789",
    baseURL: "http://localhost:8080",
    bootstrapOwnerEmails: [OWNER],
    providers: {},
  },
  plugins: [testUtils()],
});
const NOW = new Date();
const app = createWebApp({
  db,
  secret: undefined,
  auth: { auth, providers: [] },
  now: () => NOW,
}).app;

async function login(email: string): Promise<Headers> {
  const ctx = await auth.$context;
  const { user } = await ctx.internalAdapter.createOAuthUser(
    { email, name: email, emailVerified: true },
    { providerId: "github", accountId: `gh-${email}` },
  );
  const t = ctx as unknown as {
    test: { login(o: { userId: string }): Promise<{ headers: Headers }> };
  };
  return (await t.test.login({ userId: user.id })).headers;
}

let owner: Headers;
let guest: Headers;
let root = 0;
let topicA = 0;

// biome-ignore lint/suspicious/noExplicitAny: each test asserts the shape of the JSON it reads.
const stats = async (query = ""): Promise<any> => {
  const res = await app.request(`/api/stats${query}`, { headers: owner });
  expect(res.status).toBe(200);
  return res.json();
};

beforeAll(async () => {
  await runMigrations(TEST_URL);
  await db.execute(
    sql`truncate entities, mentions, sources, documents, events, topics, baselines, candidate_pool, llm_calls, profile, invites, "user" restart identity cascade`,
  );
  await db.execute(sql`insert into invites (email) values ('khach@example.com')`);
  owner = await login(OWNER);
  guest = await login("khach@example.com");
  const profiles = await db.select().from(profile).orderBy(profile.id);
  const profileId = profiles[0]?.id as number;

  const [src] = await db
    .insert(sources)
    .values({ kind: "hn", name: "HN", cadence: "x" })
    .returning({ id: sources.id });
  const sourceId = src?.id as number;
  const vector = Array.from({ length: EMBED_DIMENSIONS }, (_, i) => (i ? 0 : 1));
  const lastWeek = new Date(NOW.getTime() - 7 * 86_400_000);

  const addEvent = async (nDocs: number, seen: Date, fetched = NOW) => {
    const [e] = await db
      .insert(events)
      .values({
        title: "e",
        firstSeenAt: seen,
        lastSeenAt: seen,
        centroid: vector,
        embeddingModel: "m",
      })
      .returning({ id: events.id });
    const eventId = e?.id as number;
    const ids: number[] = [];
    for (let i = 0; i < nDocs; i++) {
      const key = `${eventId}-${i}`;
      const [d] = await db
        .insert(documents)
        .values({
          sourceId,
          externalId: key,
          url: key,
          urlCanonical: key,
          contentSha256: key,
          rawKey: key,
          contentType: "text/plain",
          fetchedAt: new Date(fetched.getTime() - 1000),
        })
        .returning({ id: documents.id });
      ids.push(d?.id as number);
      await db
        .insert(eventDocuments)
        .values({ eventId, documentId: d?.id as number, similarity: 1, reason: "new" });
    }
    return { eventId, ids };
  };
  const a = await addEvent(3, NOW); // passes, topic A
  const b = await addEvent(1, NOW); // filtered
  const old = await addEvent(1, lastWeek, lastWeek); // passed last week, topic B

  const added = await db
    .insert(topics)
    .values(["a", "b"].map((key) => ({ key, name: key.toUpperCase(), embedText: key })))
    .returning({ id: topics.id });
  const [tA, tB] = added.map((t) => t.id) as [number, number];
  topicA = tA;
  await db.insert(profileTopics).values([tA, tB].map((topicId) => ({ profileId, topicId })));
  // Topic B has the higher raw cosine on event `a`, topic A the higher R after normalising by the baseline.
  await db.insert(baselines).values([
    { metric: "relevance", topicId: tA, median: 0.1, p999: 0.5, n: 10, windowDays: 30 },
    { metric: "relevance", topicId: tB, median: 0.5, p999: 0.9, n: 10, windowDays: 30 },
  ]);
  await db.insert(docTopicScores).values([
    { documentId: a.ids[0] as number, topicId: tA, score: 0.45 },
    { documentId: a.ids[0] as number, topicId: tB, score: 0.6 },
    { documentId: old.ids[0] as number, topicId: tB, score: 0.85 },
  ]);

  const pooled = (eventId: number, at: Date) => ({
    profileId,
    periodStart: new Date(at.getTime() - 86_400_000),
    periodEnd: at,
    eventId,
    urlCanonicals: [],
    sourceId,
    r: 1,
    p: 0,
    c: 0,
    a: 0,
    f: 0,
    n: 1,
    score: 1,
    selected: true,
  });
  await db.insert(candidatePool).values([pooled(a.eventId, NOW), pooled(old.eventId, lastWeek)]);

  const entity = async (name: string, mergedInto: number | null = null) => {
    const [e] = await db
      .insert(entities)
      .values({ type: "technique", canonicalName: name, mergedInto })
      .returning({ id: entities.id });
    return e?.id as number;
  };
  root = await entity("MCP");
  const alias = await entity("Model Context Protocol", root);
  const mention = (documentId: number, entityId: number, eventId: number) => ({
    documentId,
    entityId,
    eventId,
    role: "press",
    span: "MCP",
    confidence: 1,
  });
  // Two documents of one event, under both ids of the merged entity: one event.
  await db
    .insert(mentions)
    .values([
      mention(a.ids[0] as number, root, a.eventId),
      mention(a.ids[1] as number, alias, a.eventId),
      mention(b.ids[0] as number, alias, b.eventId),
    ]);
  await db.insert(llmCalls).values({
    at: NOW,
    task: "t",
    provider: "p",
    model: "m",
    inputTokens: 1,
    outputTokens: 1,
    reasoningTokens: 0,
    costUsd: 0.21,
    latencyMs: 1,
    ok: true,
  });
  await refreshStats(db);
});
afterAll(async () => {
  await db.$bun.close();
});

describe("GET /api/stats", () => {
  test("tiles, buckets, topics and entities of 8 weeks", async () => {
    const body = await stats();
    expect(body.range).toBe("8w");
    expect(body.bucket).toBe("week");
    expect(Number.isNaN(Date.parse(body.refreshedAt))).toBe(false);
    expect(body.tiles).toEqual({
      documentsToday: 4,
      filteredShare: 0.25,
      eventsToday: 2,
      compression: 2,
      alertUpRate30d: null,
      llmCostTodayUsd: 0.21,
      llmCapUsd: null,
    });
    expect(body.buckets).toHaveLength(8);
    expect(body.buckets.map((x: { partial: boolean }) => x.partial).lastIndexOf(false)).toBe(6);
    const week = (n: number, prev: number) => [0, 0, 0, 0, 0, 0, prev, n];
    expect(body.topics).toEqual([
      { slug: "a", name: "A", counts: week(1, 0) },
      { slug: "b", name: "B", counts: week(0, 1) },
    ]);
    expect(body.entities).toEqual([
      { id: root, name: "MCP", type: "technique", counts: week(2, 0) },
    ]);
  });

  test("a topic switched off leaves the list at once", async () => {
    await db.update(profileTopics).set({ active: false }).where(eq(profileTopics.topicId, topicA));
    expect((await stats()).topics.map((t: { slug: string }) => t.slug)).toEqual(["b"]);
  });

  test("views refresh again concurrently", async () => {
    await refreshStats(db);
    expect((await stats("?range=7d")).buckets).toHaveLength(7);
  });

  test("401 without session, 403 for a non-owner, 400 for a bad range", async () => {
    expect((await app.request("/api/stats")).status).toBe(401);
    expect((await app.request("/api/stats", { headers: guest })).status).toBe(403);
    const res = await app.request("/api/stats?range=1y", { headers: owner });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "bad_request" });
  });
});

test("buckets follow Vietnam days and Monday weeks", () => {
  // Thursday 10/12/2026 20:00 UTC is already Friday 11/12 in Vietnam.
  const now = new Date("2026-12-10T20:00:00Z");
  const days = bucketsOf("7d", now);
  expect(days.buckets[0]?.start).toBe("2026-12-05");
  expect(days.buckets.at(-1)).toEqual({ start: "2026-12-11", partial: true });
  expect(bucketsOf("30d", now).buckets[0]?.start).toBe("2026-11-09");
  expect(bucketsOf("8w", now).buckets[0]?.start).toBe("2026-10-19");
  expect(bucketsOf("quarter", now).buckets).toHaveLength(13);
});
