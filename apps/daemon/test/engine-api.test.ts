/**
 * Engine page API (docs/engine-api.md): rows written straight into the DB, then read through GET /api/engine.
 * The window of 2026-03-10 is [2026-03-09T00:00Z, 2026-03-10T00:00Z) (07:00 Vietnam time).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  createDatabase,
  deliveries,
  digests,
  documents,
  EMBED_DIMENSIONS,
  eventDocuments,
  events,
  feedback,
  feedItems,
  feedSnapshots,
  fetchRuns,
  linkedPages,
  llmCalls,
  profile,
  runMigrations,
  sources,
} from "@radard/db";
import { testUtils } from "better-auth/plugins";
import { sql } from "drizzle-orm";
import { createWebApp } from "../src/web/app.ts";
import { createAuth } from "../src/web/auth.ts";

const TEST_URL = process.env.TEST_DATABASE_URL ?? "postgres://localhost:5432/radard_test_engine";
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
const app = createWebApp({
  db,
  secret: undefined,
  auth: { auth, providers: [] },
  now: () => new Date("2026-03-12T03:00:00Z"),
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

// biome-ignore lint/suspicious/noExplicitAny: each test asserts the shape of the JSON it reads.
const engine = async (query = ""): Promise<any> => {
  const res = await app.request(`/api/engine${query}`, { headers: owner });
  expect(res.status).toBe(200);
  return res.json();
};

const at = (iso: string) => new Date(iso);
const START = at("2026-03-09T00:00:00Z");
const END = at("2026-03-10T00:00:00Z");

beforeAll(async () => {
  await runMigrations(TEST_URL);
  await db.execute(
    sql`truncate sources, documents, events, linked_pages, llm_calls, profile, invites, "user" restart identity cascade`,
  );
  await db.execute(sql`insert into invites (email) values ('khach@example.com')`);
  owner = await login(OWNER);
  guest = await login("khach@example.com");
  await app.request("/api/me", { headers: owner });
  const [me] = await db.select({ id: profile.id }).from(profile).orderBy(profile.id).limit(1);
  const profileId = me?.id as number;

  const [s] = await db
    .insert(sources)
    .values({ kind: "hn", name: "HN", cadence: "*/15 * * * *" })
    .returning({ id: sources.id });
  await db.insert(sources).values({ kind: "rss", name: "Idle", cadence: "0 * * * *" });
  const sourceId = s?.id as number;
  await db.insert(fetchRuns).values([
    { sourceId, startedAt: START, status: "ok", nFetched: 10, nNew: 4 },
    {
      sourceId,
      startedAt: at("2026-03-09T23:45:00Z"),
      status: "error",
      error: "x".repeat(300),
    },
    { sourceId, startedAt: END, status: "ok", nFetched: 99, nNew: 99 },
  ]);
  await db.insert(linkedPages).values(
    ["blocked", "skipped", "skipped", "failed"].map((status, i) => ({
      urlCanonical: `p${i}`,
      url: `p${i}`,
      status,
      fetchedAt: START,
    })),
  );

  const vector = new Array(EMBED_DIMENSIONS).fill(0);
  vector[0] = 1;
  const [ev] = await db
    .insert(events)
    .values({
      title: "e",
      firstSeenAt: START,
      lastSeenAt: START,
      centroid: vector,
      embeddingModel: "m",
    })
    .returning({ id: events.id });
  const eventId = ev?.id as number;
  for (const [i, reason] of ["seed", "url", "vector", "vector", "outside"].entries()) {
    const key = `d${i}`;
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
        fetchedAt: reason === "outside" ? END : START,
      })
      .returning({ id: documents.id });
    await db
      .insert(eventDocuments)
      .values({ eventId, documentId: d?.id as number, similarity: 1, reason });
  }

  const [snap] = await db
    .insert(feedSnapshots)
    .values({
      profileId,
      periodStart: START,
      periodEnd: END,
      status: "ready",
      selectSeed: 1,
      itemCount: 2,
      feedFloor: 0.5,
      meta: {
        ranking: {
          candidates: 9,
          passedGate: 5,
          rejected: { floor: 3 },
          ms: 2400,
          decision: { counts: { inBand: 2, asked: 2, passed: 1, rejected: 1, fallback: 0 } },
        },
      },
    })
    .returning({ id: feedSnapshots.id });
  // An older snapshot without ranking info.
  await db.insert(feedSnapshots).values({
    profileId,
    periodStart: at("2026-03-08T00:00:00Z"),
    periodEnd: START,
    status: "ready",
    selectSeed: 1,
  });
  const items = await db
    .insert(feedItems)
    .values(
      [1, 2].map((position) => ({
        profileId,
        snapshotId: snap?.id as number,
        position,
        eventId: eventId + position,
        sourceId,
        title: "t",
        score: 1,
        penalty: 0,
        r: 1,
        p: 1,
        c: 1,
        a: 1,
        f: 1,
        u: 0,
        n: 1,
        reserved: false,
      })),
    )
    .returning({ id: feedItems.id });
  const fb = (i: number, kind: string) => ({
    profileId,
    channel: "web",
    recipient: "r",
    kind,
    feedItemId: items[i]?.id as number,
  });
  // The latest state per item counts: item 0 flips to dislike.
  await db.insert(feedback).values([fb(0, "like"), fb(0, "dislike"), fb(1, "like")]);

  const [dg] = await db
    .insert(digests)
    .values({
      profileId,
      channel: "telegram",
      recipient: "r",
      periodStart: START,
      periodEnd: END,
      lang: "vi",
      status: "sent",
      sentAt: at("2026-03-10T00:00:12Z"),
      meta: { plan: { items: [{}, {}] } },
    })
    .returning({ id: digests.id });
  await db.insert(deliveries).values(
    ["header", "event"].map((kind, position) => ({
      profileId,
      digestId: dg?.id as number,
      channel: "telegram",
      recipient: "r",
      messageId: `m${position}`,
      kind,
      position,
      eventId: kind === "event" ? eventId : null,
      body: "b",
    })),
  );
  const call = (when: string, ok: boolean) => ({
    at: at(when),
    task: "digest",
    provider: "p",
    model: "m",
    inputTokens: 100,
    outputTokens: 10,
    reasoningTokens: 0,
    costUsd: 0.001,
    latencyMs: 1,
    ok,
  });
  await db
    .insert(llmCalls)
    .values([
      call("2026-03-09T00:00:00Z", true),
      call("2026-03-10T00:00:12Z", false),
      call("2026-03-10T00:00:13Z", true),
    ]);
});

afterAll(async () => {
  await db.$client.end();
});

describe("GET /api/engine", () => {
  test("401, 403, 400", async () => {
    expect((await app.request("/api/engine")).status).toBe(401);
    expect((await app.request("/api/engine", { headers: guest })).status).toBe(403);
    for (const bad of ["x", "2026-02-30", ""]) {
      const res = await app.request(`/api/engine?date=${bad}`, { headers: owner });
      expect([res.status, await res.json()]).toEqual([400, { error: "bad_request" }]);
    }
  });

  test("newest ready snapshot by default, with every block", async () => {
    const r = await engine();
    expect(r).toEqual({
      date: "2026-03-10",
      period: { start: START.toISOString(), end: END.toISOString() },
      dates: ["2026-03-10", "2026-03-09"],
      collect: {
        sources: [
          {
            name: "HN",
            kind: "hn",
            enabled: true,
            cadence: "*/15 * * * *",
            runs: 2,
            failedRuns: 1,
            fetched: 10,
            new: 4,
            lastRunAt: "2026-03-09T23:45:00.000Z",
            lastStatus: "error",
            lastError: "x".repeat(200),
          },
          {
            name: "Idle",
            kind: "rss",
            enabled: true,
            cadence: "0 * * * *",
            runs: 0,
            failedRuns: 0,
            fetched: 0,
            new: 0,
            lastRunAt: null,
            lastStatus: null,
            lastError: null,
          },
        ],
        linkedPages: { ok: 0, blocked: 1, skipped: 2, failed: 1 },
      },
      process: { documents: 4, events: 1, merged: { url: 1, vector: 2, decision: 0 } },
      rank: {
        candidates: 9,
        passedGate: 5,
        gate: { inBand: 2, asked: 2, passed: 1, rejected: 1, fallback: 0 },
        rejected: { floor: 3 },
        selected: 2,
        feedFloor: 0.5,
        ms: 2400,
        taste: { scored: 0 },
        signals: null,
      },
      digest: {
        status: "sent",
        sentAt: "2026-03-10T00:00:12.000Z",
        planned: 2,
        sent: 1,
        error: null,
      },
      feedback: { up: 1, down: 1 },
      knowledge: { enabled: false, mentions: 0, entities: 0 },
      llm: [
        {
          task: "digest",
          calls: 2,
          failed: 1,
          inputTokens: 200,
          outputTokens: 20,
          costUsd: 0.002,
        },
      ],
    });
  });

  test("missing values stay null", async () => {
    const none = {
      candidates: null,
      passedGate: null,
      gate: null,
      rejected: null,
      selected: null,
      feedFloor: null,
      ms: null,
      taste: null,
      signals: null,
    };
    const old = await engine("?date=2026-03-09");
    expect([old.rank, old.digest]).toEqual([{ ...none, taste: { scored: 0 } }, null]);
    const empty = await engine("?date=2026-01-01");
    expect([empty.rank, empty.digest, empty.llm, empty.feedback]).toEqual([
      none,
      null,
      [],
      { up: 0, down: 0 },
    ]);
  });
});
