/**
 * Knowledge read routes, stage A (docs/knowledge-api.md): /api/entities, /api/entities/:id and the `entities` field
 * of the feed and event detail. Data is written straight into the DB.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  createDatabase,
  documents,
  EMBED_DIMENSIONS,
  entities,
  entityAliases,
  eventDocuments,
  events,
  feedItems,
  feedSnapshots,
  mentions,
  profile,
  runMigrations,
  sources,
} from "@radard/db";
import { testUtils } from "better-auth/plugins";
import { eq, sql } from "drizzle-orm";
import { entityCounts, entityMap } from "../src/jobs/knowledge-read.ts";
import { createWebApp } from "../src/web/app.ts";
import { createAuth } from "../src/web/auth.ts";

const TEST_URL = process.env.TEST_DATABASE_URL ?? "postgres://localhost:5432/radard_test";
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
const app = createWebApp({ db, secret: undefined, auth: { auth, providers: [] } }).app;

let headers: Headers;
let nova = 0;
let merged = 0;
let lib = 0;
let eventId = 0;

/** The JSON body, loosely typed: each test asserts its shape. */
// biome-ignore lint/suspicious/noExplicitAny: each test asserts the shape of the JSON it reads.
type Body = Record<string, any>;
const get = async (path: string) => {
  const res = await app.request(path, { headers });
  return { status: res.status, body: (await res.json()) as Body };
};

async function entity(type: string, name: string, alias: string, mergedInto?: number) {
  const [e] = await db
    .insert(entities)
    .values({ type, canonicalName: name, mergedInto: mergedInto ?? null })
    .returning({ id: entities.id });
  const id = e?.id as number;
  await db.insert(entityAliases).values({ entityId: id, alias, source: "extract" });
  return id;
}

beforeAll(async () => {
  await runMigrations(TEST_URL);
  await db.execute(
    sql`truncate entities, entity_aliases, entity_merges, mentions, sources, documents, events, profile, feed_snapshots, invites, "user" restart identity cascade`,
  );
  const ctx = await auth.$context;
  const { user } = await ctx.internalAdapter.createOAuthUser(
    { email: OWNER, name: OWNER, emailVerified: true },
    { providerId: "github", accountId: "gh-owner" },
  );
  const t = ctx as unknown as {
    test: { login(o: { userId: string }): Promise<{ headers: Headers }> };
  };
  headers = (await t.test.login({ userId: user.id })).headers;
  const [p] = await db.select({ id: profile.id }).from(profile).where(eq(profile.userId, user.id));
  const profileId = p?.id as number;

  const src = await db
    .insert(sources)
    .values([
      { kind: "hn", name: "HN", cadence: "* * * * *" },
      { kind: "arxiv", name: "arXiv", cadence: "* * * * *" },
    ])
    .returning({ id: sources.id });
  const docs = await db
    .insert(documents)
    .values(
      [0, 1].map((i) => ({
        sourceId: src[i]?.id as number,
        externalId: `d${i}`,
        url: `https://x.com/d${i}`,
        urlCanonical: `https://x.com/d${i}`,
        title: i === 0 ? "HN thread" : null,
        publishedAt: new Date(`2026-12-0${i + 3}T01:00:00Z`),
        contentSha256: `d${i}`,
        rawKey: `r/d${i}`,
        contentType: "text/plain",
      })),
    )
    .returning({ id: documents.id });
  const [d0, d1] = docs.map((d) => d.id) as [number, number];
  const at = new Date("2026-12-03T00:00:00Z");
  const [ev] = await db
    .insert(events)
    .values({
      title: "Nova released",
      firstSeenAt: at,
      lastSeenAt: at,
      centroid: new Array<number>(EMBED_DIMENSIONS).fill(0.1),
      embeddingModel: "fake",
    })
    .returning({ id: events.id });
  eventId = ev?.id as number;
  await db
    .insert(eventDocuments)
    .values([d0, d1].map((documentId) => ({ eventId, documentId, similarity: 1, reason: "seed" })));

  nova = await entity("model", "Nova-7B", "nova-7b");
  merged = await entity("model", "Nova 7B Đặc Biệt", "nova-7b-đặc-biệt", nova);
  lib = await entity("library", "vLLM", "vllm");
  await entity("library", "unmentioned", "unmentioned");
  const m = (documentId: number, entityId: number, role: string, stance: string | null) => ({
    documentId,
    entityId,
    eventId,
    role,
    stance,
    span: "quote",
    confidence: 1,
  });
  await db.insert(mentions).values([
    m(d0, nova, "community", "skeptical"),
    // Same document through the merged entity: counted once.
    m(d0, merged, "community", "skeptical"),
    m(d1, merged, "technical", null),
    m(d1, lib, "technical", null),
  ]);

  const [snap] = await db
    .insert(feedSnapshots)
    .values({
      profileId,
      periodStart: at,
      periodEnd: at,
      status: "ready",
      selectSeed: 1,
      itemCount: 1,
    })
    .returning({ id: feedSnapshots.id });
  await db.insert(feedItems).values({
    profileId,
    snapshotId: snap?.id as number,
    position: 1,
    eventId,
    sourceId: src[0]?.id as number,
    documentIds: [d0, d1],
    title: "Nova released",
    score: 1,
    penalty: 0,
    reserved: false,
    r: 1,
    p: 1,
    c: 1,
    a: 1,
    f: 1,
    u: 1,
    n: 1,
  });
});
afterAll(async () => {
  await db.$bun.close();
});

describe("GET /api/entities", () => {
  test("lists merge targets with cluster counts; unmentioned entities are left out", async () => {
    const { status, body } = await get("/api/entities");
    expect(status).toBe(200);
    expect(body.nextCursor).toBeNull();
    expect(body.items).toEqual([
      {
        id: nova,
        type: "model",
        name: "Nova-7B",
        status: "temp",
        firstSeenAt: "2026-12-03T01:00:00.000Z",
        mentionCount: 2,
        sourceCount: 2,
      },
      expect.objectContaining({ id: lib, mentionCount: 1 }),
    ]);
  });

  test("q matches aliases with and without diacritics; type filters", async () => {
    for (const q of ["dac biet", "đặc biệt", "NOVA 7B"]) {
      const { body } = await get(`/api/entities?q=${encodeURIComponent(q)}`);
      expect(body.items.map((i: { id: number }) => i.id)).toEqual([nova]);
    }
    const { body } = await get("/api/entities?type=library");
    expect(body.items.map((i: { id: number }) => i.id)).toEqual([lib]);
    expect((await get("/api/entities?q=%25")).body.items).toEqual([]);
  });

  test("bad input is rejected", async () => {
    expect((await get("/api/entities?type=x")).body).toEqual({ error: "bad_request" });
    expect((await get("/api/entities?cursor=zzz")).body).toEqual({ error: "invalid_cursor" });
  });
});

describe("GET /api/entities/:id", () => {
  test("a merged id returns the target with aliases, events and one mention per document", async () => {
    const { status, body } = await get(`/api/entities/${merged}`);
    expect(status).toBe(200);
    expect(body.id).toBe(nova);
    expect(body.aliases).toEqual(["nova-7b", "nova-7b-đặc-biệt"]);
    expect(body.events).toEqual([
      {
        eventId,
        title: "Nova released",
        kind: null,
        occurredAt: "2026-12-03T00:00:00.000Z",
        mentions: [
          expect.objectContaining({ role: "technical", title: "https://x.com/d1", stance: null }),
          {
            documentId: expect.any(Number),
            role: "community",
            stance: "skeptical",
            sourceName: "HN",
            title: "HN thread",
            url: "https://x.com/d0",
            quote: "quote",
            publishedAt: "2026-12-03T01:00:00.000Z",
          },
        ],
      },
    ]);
  });

  test("unknown id is 404", async () => {
    for (const id of ["999999", "abc"]) {
      expect((await get(`/api/entities/${id}`)).status).toBe(404);
    }
  });
});

describe("entities of feed and event detail", () => {
  test("both carry the merged targets", async () => {
    const expected = [
      { id: nova, type: "model", name: "Nova-7B" },
      { id: lib, type: "library", name: "vLLM" },
    ];
    expect((await get("/api/feed")).body.items[0].entities).toEqual(expected);
    expect((await get(`/api/events/${eventId}`)).body.entities).toEqual(expected);
  });
});

describe("GET /api/entities/map", () => {
  test("merged entities are one node; entities of one event share an edge", async () => {
    const map = await entityMap(db, { now: new Date("2026-12-05T00:00:00Z") });
    expect(map.nodes.map((n) => [n.id, n.mentions])).toEqual([
      [nova, 2],
      [lib, 1],
    ]);
    expect(map.edges).toEqual([
      { a: Math.min(nova, lib), b: Math.max(nova, lib), stories: ["Nova released"] },
    ]);
  });
  test("nothing older than the window; the route is not read as an entity id", async () => {
    const old = await entityMap(db, { now: new Date("2027-01-01T00:00:00Z") });
    expect(old).toEqual({ nodes: [], edges: [] });
    const res = await get("/api/entities/map");
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.nodes)).toBe(true);
  });
});

describe("GET /api/entities/summary", () => {
  test("totals match the entities that are not merged away", async () => {
    const [row] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from entities where merged_into is null`,
    );
    const body = await entityCounts(db);
    expect(body.total).toBe(row?.n ?? -1);
    expect(body.official + body.temp).toBe(body.total);
    expect(Object.values(body.byType).reduce((a, b) => a + b, 0)).toBe(body.total);
    expect(body.mentions7d).toBeLessThanOrEqual(body.mentions);
    expect(body.rising.every((r) => r.mentions7d > r.mentionsPrev7d)).toBe(true);
    expect(body.rising.length).toBeLessThanOrEqual(10);
    expect(body.newest.length).toBeLessThanOrEqual(10);
    expect(body.daily).toHaveLength(28);
  });
});
