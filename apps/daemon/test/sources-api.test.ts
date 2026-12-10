/**
 * Sources page API (docs/sources-api.md). Nothing here runs a fetch: "run" is checked by the job it
 * leaves in the real pg-boss queue.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  createDatabase,
  documents,
  fetchRuns,
  runMigrations,
  sourceState,
  sources,
} from "@radard/db";
import { testUtils } from "better-auth/plugins";
import { sql } from "drizzle-orm";
import { createBoss, enqueueFetch, ensureQueues, QUEUE } from "../src/boss.ts";
import { isValidCron } from "../src/sources/config.ts";
import { createWebApp } from "../src/web/app.ts";
import { createAuth } from "../src/web/auth.ts";

const TEST_URL = process.env.TEST_DATABASE_URL ?? "postgres://localhost:5432/radard_test_sources";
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
const NOW = new Date("2026-03-12T03:00:00Z");
const boss = createBoss(TEST_URL, { schedule: false });
const app = createWebApp({
  db,
  secret: undefined,
  auth: { auth, providers: [] },
  now: () => NOW,
  enqueueFetch: (id) => enqueueFetch(boss, id),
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

const call = async (method: string, path: string, body?: unknown, headers = owner) => {
  const h = new Headers(headers);
  if (body !== undefined) h.set("content-type", "application/json");
  const res = await app.request(`/api/sources${path}`, {
    method,
    headers: h,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  // biome-ignore lint/suspicious/noExplicitAny: each test asserts the shape of the JSON it reads.
  return { status: res.status, json: (await res.json()) as any };
};

const ago = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000);

async function addSource(
  name: string,
  values: Partial<typeof sources.$inferInsert> = {},
): Promise<number> {
  const [s] = await db
    .insert(sources)
    .values({ kind: "hn", name, cadence: "0 * * * *", ...values })
    .returning({ id: sources.id });
  return s?.id as number;
}

async function addDocs(sourceId: number, hoursAgo: number[]) {
  await db.insert(documents).values(
    hoursAgo.map((h) => ({
      sourceId,
      externalId: `d${h}`,
      url: `https://example.com/${sourceId}/${h}`,
      urlCanonical: `https://example.com/${sourceId}/${h}`,
      contentSha256: "x",
      rawKey: "x",
      contentType: "text/plain",
      fetchedAt: ago(h),
    })),
  );
}

const run = (sourceId: number, hoursAgo: number, status = "ok", error?: string) =>
  db.insert(fetchRuns).values({
    sourceId,
    startedAt: ago(hoursAgo),
    finishedAt: ago(hoursAgo),
    status,
    error,
  });

beforeAll(async () => {
  await runMigrations(TEST_URL);
  await boss.start();
  await ensureQueues(boss);
  await boss.deleteAllJobs(QUEUE.fetch);
  await db.execute(
    sql`truncate sources, documents, profile, invites, "user" restart identity cascade`,
  );
  await db.execute(sql`insert into invites (email) values ('khach@example.com')`);
  owner = await login(OWNER);
  guest = await login("khach@example.com");
  await app.request("/api/me", { headers: owner });
});
afterAll(async () => {
  await boss.stop({ graceful: false });
  await db.$bun.close();
});

describe("GET /api/sources", () => {
  test("health: error verbatim, silent by own rhythm, healthy, and null without a run", async () => {
    const failing = await addSource("failing");
    await run(failing, 3);
    await run(failing, 1, "error", "HTTP 500 https://hn.algolia.com/api/v1/search_by_date");
    // Daily arrivals for 10 days, then nothing for 3 days.
    const silent = await addSource("silent");
    await addDocs(silent, [72, 96, 120, 144, 168, 192, 216, 240, 264, 288]);
    await run(silent, 1, "not_modified");
    // Weekly arrivals: 3 quiet days are normal for this one.
    const weekly = await addSource("weekly");
    await addDocs(weekly, [72, 240, 408]);
    await run(weekly, 1);
    const fresh = await addSource("fresh", { config: { backfillHours: 24, apiKey: "secret" } });
    await addDocs(fresh, [1, 2, 30]);
    await run(fresh, 1);
    await db.insert(sourceState).values({ sourceId: fresh, state: { cursor: "hidden" } });
    const never = await addSource("never");

    const { status, json } = await call("GET", "");
    expect(status).toBe(200);
    const by = new Map(json.sources.map((s: { id: number }) => [s.id, s]));
    expect(by.get(failing)).toMatchObject({
      status: "error",
      lastRun: { error: "HTTP 500 https://hn.algolia.com/api/v1/search_by_date" },
      notModifiedRatio: null,
    });
    expect(by.get(silent)).toMatchObject({ status: "silent", new24h: 0 });
    expect(by.get(weekly)).toMatchObject({ status: "healthy" });
    expect(by.get(fresh)).toMatchObject({
      status: "healthy",
      new24h: 2,
      config: { backfillHours: 24 },
    });
    expect(by.get(never)).toMatchObject({ status: null, lastRun: null, lastNewAt: null });
    expect(JSON.stringify(json)).not.toMatch(/secret|hidden/);
  });

  test("304 share over the last 24 hours, null without counted requests", async () => {
    const counted = await addSource("counted");
    const old = await addSource("old runs");
    await run(old, 1);
    await db.insert(fetchRuns).values(
      [
        { startedAt: ago(1), nRequests: 3, nNotModified: 3 },
        { startedAt: ago(2), nRequests: 5, nNotModified: 4 },
        { startedAt: ago(30), nRequests: 100, nNotModified: 0 },
      ].map((r) => ({ ...r, sourceId: counted, status: "ok" })),
    );
    const { json } = await call("GET", "");
    const ratio = (id: number) =>
      json.sources.find((s: { id: number }) => s.id === id).notModifiedRatio;
    expect(ratio(counted)).toBe(0.875);
    expect(ratio(old)).toBeNull();
  });

  test("owners only", async () => {
    expect((await call("GET", "", undefined, guest)).status).toBe(403);
    expect((await call("POST", "/1/run", undefined, guest)).status).toBe(403);
  });
});

describe("add and edit", () => {
  const valid = {
    kind: "github",
    name: "My repos",
    cadence: "0 * * * *",
    config: { repos: ["oven-sh/bun"] },
  };

  test("adds a source with the defaults of its kind, then disables it", async () => {
    const created = await call("POST", "", valid);
    expect(created.status).toBe(201);
    expect(created.json).toMatchObject({ ...valid, enabled: true, status: null });
    const [row] = await db.select().from(sources).where(sql`name = 'My repos'`);
    expect(row).toMatchObject({ defaultRole: "technical", trustScore: 0.8 });

    const patched = await call("PATCH", `/${created.json.id}`, { enabled: false });
    expect(patched.json).toMatchObject({ enabled: false, config: valid.config });
    expect((await call("POST", "", valid)).json).toEqual({ error: "name_taken" });
    expect((await call("PATCH", `/${created.json.id}`, { name: "never" })).status).toBe(409);
    expect((await call("PATCH", "/999999", { enabled: true })).status).toBe(404);
    expect((await call("PATCH", `/${created.json.id}`, {})).status).toBe(400);
    expect((await call("PATCH", `/${created.json.id}`, { kind: "hn" })).status).toBe(400);
  });

  test("rejects unknown kinds, unsafe config and bad cron", async () => {
    const bad = [
      { ...valid, name: "a", kind: "rss" },
      { ...valid, name: "b", config: { repos: ["../user"] } },
      { ...valid, name: "c", config: { repos: ["a/.."] } },
      { ...valid, name: "d", config: { repos: ["a/b?x=1"] } },
      { ...valid, name: "e", config: { repos: ["a/b"], url: "http://127.0.0.1" } },
      { kind: "arxiv", name: "f", cadence: valid.cadence, config: { categories: ["cs.CL)"] } },
      { kind: "arxiv", name: "g", cadence: valid.cadence },
      { ...valid, name: "h", cadence: "* * * * * *" },
    ];
    for (const b of bad) expect((await call("POST", "", b)).status).toBe(400);
    expect((await call("POST", "", bad[1])).json.field).toBe("config.repos.0");
  });

  test("cron", () => {
    for (const c of ["*/15 * * * *", "30 1 * * *", "0 9 * * MON-FRI"]) {
      expect(isValidCron(c)).toBe(true);
    }
    for (const c of ["", "@daily", "61 * * * *", "0 0 31 2 *", "* * * *", "0 * * * * *"]) {
      expect(isValidCron(c)).toBe(false);
    }
  });
});

describe("POST /api/sources/:id/run", () => {
  test("queues one fetch job and refuses a second one while it waits or runs", async () => {
    const id = await addSource("runnable", { enabled: false });
    const first = await call("POST", `/${id}/run`);
    expect(first.status).toBe(202);
    expect((await call("POST", `/${id}/run`)).json).toEqual({ error: "already_running" });

    const [job] = await boss.fetch(QUEUE.fetch);
    expect(job?.data).toEqual({ sourceId: id });
    expect((await call("POST", `/${id}/run`)).status).toBe(409);

    await boss.complete(QUEUE.fetch, first.json.jobId);
    expect((await call("POST", `/${id}/run`)).status).toBe(202);
    expect((await call("POST", "/999999/run")).status).toBe(404);
  });
});
