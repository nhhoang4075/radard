/** Stage A knowledge on the test DB with a fake model and a fake embedder (no network). */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { fakeEmbedding, fakeLlm } from "@radard/adapters/ai-fake";
import {
  candidatePool,
  createDatabase,
  docText,
  documents,
  EMBED_DIMENSIONS,
  entities,
  eventDocuments,
  events,
  mentions,
  profile,
  runMigrations,
  sources,
} from "@radard/db";
import { asc, sql } from "drizzle-orm";
import { exportPairs, labelPairs, scoreResolver } from "../src/jobs/knowledge-eval.ts";
import { runExtraction } from "../src/jobs/knowledge-extract.ts";
import { knowledgeStats, mergeEntities, splitEntity } from "../src/jobs/knowledge-registry.ts";

const TEST_URL = process.env.TEST_DATABASE_URL ?? "postgres://localhost:5432/radard_test";
const db = createDatabase(TEST_URL, { max: 4 });
const embedder = fakeEmbedding({ dimensions: EMBED_DIMENSIONS });
let hn = 0;
let arxiv = 0;
let profileId = 0;
let seq = 0;

async function addEvent(sourceId: number, text: string): Promise<number> {
  const n = ++seq;
  const now = new Date();
  const [d] = await db
    .insert(documents)
    .values({
      sourceId,
      externalId: `k${n}`,
      url: `https://x.com/k${n}`,
      urlCanonical: `https://x.com/k${n}`,
      title: text,
      contentSha256: `k${n}`,
      rawKey: `r/k${n}`,
      contentType: "text/plain",
    })
    .returning({ id: documents.id });
  const documentId = d?.id as number;
  const vector = new Array<number>(EMBED_DIMENSIONS).fill(0.1);
  await db
    .insert(docText)
    .values({ documentId, text, lang: "eng", embedding: vector, embeddingModel: "fake" });
  const [e] = await db
    .insert(events)
    .values({
      title: text,
      firstSeenAt: now,
      lastSeenAt: now,
      centroid: vector,
      embeddingModel: "fake",
    })
    .returning({ id: events.id });
  const eventId = e?.id as number;
  await db.insert(eventDocuments).values({ eventId, documentId, similarity: 1, reason: "seed" });
  await db.insert(candidatePool).values({
    profileId,
    periodStart: now,
    periodEnd: now,
    eventId,
    urlCanonicals: [],
    sourceId,
    r: 1,
    p: 1,
    c: 1,
    a: 1,
    f: 1,
    n: 1,
    score: 1,
    selected: true,
  });
  return eventId;
}

/** The fake extractor reads `type:name` or `type:org:name` tokens written in brackets in the document. */
const llm = fakeLlm({
  reply: (prompt, system) => {
    if (system?.startsWith("You decide")) return '{"choice":0}';
    const found = [...prompt.matchAll(/\[(\w+):(?:([\w-]+):)?([^\]]+)\]/g)];
    return JSON.stringify({
      mentions: found.map((m) => ({
        doc: 1,
        type: m[1],
        org: m[2] ?? null,
        name: m[3],
        stance: "skeptical",
        span: `about ${m[3]} here`,
        confidence: 0.9,
      })),
    });
  },
});

const run = (apply = true) => runExtraction({ db, llm, embedder }, { days: 2, apply });
const registry = () => db.select().from(entities).orderBy(asc(entities.id));

beforeAll(async () => {
  await runMigrations(TEST_URL);
});
beforeEach(async () => {
  await db.execute(
    sql`truncate entities, entity_aliases, entity_merges, mentions, knowledge_extractions, sources, documents, events, profile, candidate_pool restart identity cascade`,
  );
  const rows = await db
    .insert(sources)
    .values([
      { kind: "hn", name: "HN", cadence: "* * * * *", defaultRole: "community" },
      { kind: "arxiv", name: "arXiv", cadence: "* * * * *", defaultRole: "technical" },
    ])
    .returning({ id: sources.id });
  hn = rows[0]?.id as number;
  arxiv = rows[1]?.id as number;
  const [p] = await db.insert(profile).values({ promptContext: "" }).returning({ id: profile.id });
  profileId = p?.id as number;
});
afterAll(async () => {
  await db.$bun.close();
});

describe("extraction", () => {
  test("dry run calls nothing; a run is idempotent; spellings join and variants do not", async () => {
    await addEvent(hn, "[model:alpha:Nova-7B] released");
    await addEvent(hn, "[model:Nova 7B] and [model:Nova-7B-Instruct] tested");
    const dry = await run(false);
    expect(dry).toMatchObject({ pending: 2, calls: 2, extracted: 0 });
    expect(dry.estimatedCostUsd).toBeGreaterThan(0);
    expect(await registry()).toEqual([]);

    expect(await run()).toMatchObject({ extracted: 2, failed: 0, mentions: 3, created: 2 });
    expect(await run()).toMatchObject({ pending: 0, extracted: 0 });
    const names = (await registry()).map((e) => e.canonicalName);
    expect(names.length).toBe(2);
    const rows = await db.select().from(mentions);
    expect(rows.every((m) => m.role === "community" && m.stance === "skeptical")).toBe(true);
  });

  test("temp becomes official with a technical source; no person from arXiv alone", async () => {
    await addEvent(hn, "[model:Orion] news");
    await run();
    expect((await registry())[0]?.status).toBe("temp");
    await addEvent(arxiv, "[model:Orion] paper by [person:Jane Doe]");
    await run();
    expect(await registry()).toMatchObject([{ canonicalName: "Orion", status: "official" }]);
    expect((await db.select().from(mentions)).at(-1)?.stance).toBeNull();
  });

  test("no key: skipped, nothing recorded", async () => {
    await addEvent(hn, "[model:Orion] news");
    const r = await runExtraction({ db, llm: null, embedder }, { days: 2, apply: true });
    expect(r.skipped).toBe("no_key");
    expect((await knowledgeStats(db)).extractedEvents).toBe(0);
  });
});

describe("merge, split and eval", () => {
  test("a merge redirects new mentions; a split restores them", async () => {
    await addEvent(hn, "[library:Falcon] news");
    await addEvent(hn, "[library:Kestrel] news");
    await run();
    const [a, b] = await registry();
    const [from, into] = [a?.id as number, b?.id as number];
    await mergeEntities(db, from, into, "thử", "test");
    await expect(mergeEntities(db, into, from, "vòng", "test")).rejects.toThrow();
    await addEvent(hn, `[library:${a?.canonicalName}] again`);
    await run();
    expect((await registry()).length).toBe(2);
    expect((await knowledgeStats(db)).entities).toEqual([
      { type: "library", status: "temp", count: 1 },
    ]);

    // A mention that landed on the target although its quote names the merged one is handed back.
    await db.execute(
      sql`update mentions set entity_id = ${into} where id = (select max(id) from mentions)`,
    );
    expect(await splitEntity(db, from, "nhầm", "test")).toEqual({ from: into, moved: 1 });
    const rows = await db.select().from(mentions);
    expect(rows.filter((m) => m.entityId === from).length).toBe(2);
    expect(rows.filter((m) => m.entityId === into).length).toBe(1);
  });

  test("the same name under another organisation goes to the model", async () => {
    await addEvent(hn, "[model:alpha:Nova-7B] released");
    await run();
    await addEvent(hn, "[model:beta:Nova-7B] released");
    expect(await run()).toMatchObject({ created: 1, resolveCalls: 1 });
    await addEvent(hn, "[model:beta:Nova-7B] again");
    expect(await run()).toMatchObject({ created: 0, resolveCalls: 0 });
  });

  test("pairs are exported, labelled by two models and scored", async () => {
    await addEvent(
      hn,
      "[model:alpha:Nova-7B] and [model:alpha:Nova-3B] and [model:alpha:Orion 9B]",
    );
    await run();
    const pairs = await exportPairs(db, 10);
    expect(pairs.length).toBe(3);
    const answer = (label: string) => fakeLlm({ reply: () => `{"label":"${label}"}` });
    const file = await labelPairs(pairs, answer("different"), answer("same"));
    expect(file.review.length).toBe(3);
    expect(await scoreResolver(db, file, null, null)).toMatchObject({ scored: 0, unresolved: 3 });
    for (const p of file.review) p.label = "different";
    expect(await scoreResolver(db, file, null, null)).toMatchObject({ scored: 3, fp: 0 });
  });
});
