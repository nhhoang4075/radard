/** The web Profile page API (docs/profile-api.md) on the test DB, with fake models. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { DecisionProvider, LlmProvider } from "@radard/core";
import { createDatabase, profile, profileChannels, runMigrations } from "@radard/db";
import { sql } from "drizzle-orm";
import { Hono } from "hono";
import { listLibrary, listProfileTopics, pickTopics, seedLibrary } from "../src/jobs/topics.ts";
import type { SessionEnv } from "../src/web/middleware/session.ts";
import { PROFILE_DAILY_LIMITS, profileRoute } from "../src/web/routes/profile.ts";

const TEST_URL = process.env.TEST_DATABASE_URL ?? "postgres://localhost:5432/radard_test";
const db = createDatabase(TEST_URL, { max: 2 });

let llmCalls = 0;
const llm = {
  generateText: async ({ task }: { task: string }) => {
    llmCalls++;
    if (task === "profile_describe")
      return "The reader builds agents in TypeScript and follows model releases closely.";
    if (task === "topic_describe")
      return "Databases: Postgres, pgvector, query planners, indexing and replication.";
    return JSON.stringify([
      {
        labelVi: "Cơ sở dữ liệu",
        descriptionEn:
          "Databases: Postgres, pgvector, query planners, indexing, caching and replication techniques",
        why: "Bạn dùng Postgres hằng ngày.",
      },
    ]);
  },
} as unknown as LlmProvider;
const decider = {
  decide: async ({ questions }: { questions: Record<string, unknown> }) => ({
    answers: Object.fromEntries(Object.keys(questions).map((k) => [k, { probability: 0.1 }])),
  }),
} as unknown as DecisionProvider;

let at = new Date("2026-11-10T03:00:00Z");
const route = () => profileRoute({ db, llm, decider, embedder: null, now: () => at });
let shared = route();

/** The same route instance behind a session of `profileId`. */
function as(profileId: number, isOwner = false) {
  const app = new Hono<SessionEnv>()
    .use("*", async (c, next) => {
      c.set("profileId", profileId);
      c.set("isOwner", isOwner);
      await next();
    })
    .route("/p", shared);
  return async (method: string, path: string, body?: unknown) => {
    const res = await app.request(`/p${path === "/" ? "" : path}`, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    // biome-ignore lint/suspicious/noExplicitAny: test reads of JSON answers
    return { status: res.status, json: (await res.json()) as any };
  };
}

const chosen = async (profileId: number) =>
  (await listLibrary(db, profileId)).filter((t) => t.chosen).map((t) => t.key);
const libraryKey = async (key: string) =>
  `l:${(await listLibrary(db, 1)).find((t) => t.key === key)?.id}`;

beforeAll(async () => {
  await runMigrations(TEST_URL);
});
beforeEach(async () => {
  await db.execute(sql`truncate profile, topics restart identity cascade`);
  await db.insert(profile).values([
    { id: 1, promptContext: "context one", description: "one" },
    { id: 2, promptContext: "", description: null },
  ]);
  await seedLibrary(db);
  shared = route();
  llmCalls = 0;
  at = new Date("2026-11-10T03:00:00Z");
});
afterAll(async () => {
  await db.$bun.close();
});

describe("GET /api/profile", () => {
  test("returns only the session profile, without the chat id", async () => {
    await db.insert(profileChannels).values({ profileId: 1, channel: "telegram", recipient: "42" });
    await pickTopics(db, 1, ["agents"]);
    const one = await as(1)("GET", "/");
    expect(one.json.description).toBe("one");
    expect(one.json.topics.filter((t: { chosen: boolean }) => t.chosen)).toHaveLength(1);
    expect(one.json.channels).toEqual([{ channel: "telegram", connected: true, enabled: true }]);
    expect(one.json.digest).toEqual({ hourVn: 7, maxItems: 7 });
    expect(JSON.stringify(one.json)).not.toContain('"42"');

    const two = await as(2)("GET", "/");
    expect(two.json.description).toBeNull();
    expect(two.json.topics.filter((t: { chosen: boolean }) => t.chosen)).toEqual([]);
    expect(two.json.channels[0].connected).toBe(false);
  });
});

describe("PUT /api/profile/description", () => {
  test("saves the words and the English context", async () => {
    const res = await as(2)("PUT", "/description", { description: "Tôi làm agent" });
    expect(res.json.rewritten).toBe(true);
    expect(res.json.description).toBe("Tôi làm agent");
    expect(res.json.promptContext).toStartWith("The reader");
    expect((await as(1)("GET", "/")).json.description).toBe("one");
  });

  test("over the daily limit: words saved, no model call, resets next Vietnam day", async () => {
    const me = as(1);
    for (let i = 0; i < PROFILE_DAILY_LIMITS.describe; i++) {
      await me("PUT", "/description", { description: `v${i}` });
    }
    const over = await me("PUT", "/description", { description: "last words" });
    expect(over.json).toMatchObject({
      description: "last words",
      rewritten: false,
      reason: "limit_reached",
    });
    expect(llmCalls).toBe(PROFILE_DAILY_LIMITS.describe);
    // Another profile has its own count.
    expect((await as(2)("PUT", "/description", { description: "x" })).json.rewritten).toBe(true);
    at = new Date("2026-11-10T17:00:00Z");
    expect((await me("PUT", "/description", { description: "y" })).json.rewritten).toBe(true);
  });

  test("rejects an empty or oversized description", async () => {
    for (const description of ["  ", "a".repeat(4001)]) {
      expect((await as(1)("PUT", "/description", { description })).status).toBe(400);
    }
    expect(llmCalls).toBe(0);
  });
});

describe("suggestions and Save", () => {
  test("a new topic is created only on Save, once, from the server's own copy", async () => {
    const me = as(1);
    const s = await me("POST", "/suggestions");
    expect(s.status).toBe(200);
    expect(s.json.newTopics).toEqual([
      { key: "n:0", label: "Cơ sở dữ liệu", why: "Bạn dùng Postgres hằng ngày." },
    ]);
    expect(await listProfileTopics(db, 1)).toEqual([]);

    const agents = await libraryKey("agents");
    const save = { on: [agents], suggestionId: s.json.suggestionId, add: ["n:0"] };
    // Another profile cannot save this suggestion.
    expect((await as(2)("PUT", "/topics", save)).status).toBe(409);
    const done = await me("PUT", "/topics", save);
    expect(done.json.followed).toBe(2);
    expect((await listProfileTopics(db, 1)).map((t) => t.label)).toContain("Cơ sở dữ liệu");
    expect((await me("PUT", "/topics", save)).json.error).toBe("expired");
    expect(await chosen(2)).toEqual([]);
  });

  test("no description, and the daily limit", async () => {
    expect((await as(2)("POST", "/suggestions")).json.error).toBe("no_description");
    const me = as(1);
    for (let i = 0; i < PROFILE_DAILY_LIMITS.suggest; i++) await me("POST", "/suggestions");
    const before = llmCalls;
    expect((await me("POST", "/suggestions")).status).toBe(429);
    expect(llmCalls).toBe(before);
  });

  test("own-words topic: drafted, saved on Save, switched off by its owner only", async () => {
    const me = as(1);
    const d = await me("POST", "/topics/draft", { label: "DB", description: "cơ sở dữ liệu" });
    expect(await listProfileTopics(db, 1)).toEqual([]);
    expect((await as(2)("PUT", "/topics", { drafts: [d.json.draftId] })).status).toBe(409);
    const saved = await me("PUT", "/topics", { drafts: [d.json.draftId] });
    expect(saved.json.followed).toBe(1);
    const key = saved.json.topics.find((t: { label: string }) => t.label === "DB").key;
    expect((await as(2)("PUT", "/topics", { off: [key] })).status).toBe(400);
    expect((await me("PUT", "/topics", { off: [key] })).json.followed).toBe(0);
    expect((await me("PUT", "/topics", { on: [key] })).json.followed).toBe(1);

    const dup = await me("POST", "/topics/draft", { label: "db", description: "again" });
    expect((await me("PUT", "/topics", { drafts: [dup.json.draftId] })).json.error).toBe(
      "duplicate_topic",
    );
  });
});

describe("taste text", () => {
  test("only the owner reads and writes it, within the length limit", async () => {
    expect((await as(1)("GET", "/")).json).not.toHaveProperty("taste");
    expect((await as(1)("PUT", "/taste", { text: "x" })).status).toBe(403);
    const owner = as(1, true);
    expect((await owner("GET", "/")).json.taste).toMatchObject({
      text: "",
      textChars: 1800,
      maxChars: 8000,
    });
    expect((await owner("PUT", "/taste", { text: "  " })).status).toBe(400);
    expect((await owner("PUT", "/taste", { text: "ư".repeat(8001) })).status).toBe(413);
    const saved = await owner("PUT", "/taste", { text: ` ${"ư".repeat(8000)} ` });
    expect(saved.status).toBe(200);
    expect((await owner("GET", "/")).json.taste.text).toBe("ư".repeat(8000));
    expect((await as(2, true)("GET", "/")).json.taste.text).toBe("");
    expect(llmCalls).toBe(0);
  });
});
