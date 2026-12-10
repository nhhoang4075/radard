/** GET /api/search: parameter checks and the session gate (ranking itself is covered by chat-tools.test.ts). */
import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import type { SessionEnv } from "../src/web/middleware/session.ts";
import { searchRoute } from "../src/web/routes/search.ts";

// No query reaches the database for a rejected request.
const app = new Hono<SessionEnv>()
  .use("*", async (c, next) => {
    c.set("profileId", 1);
    await next();
  })
  .route("/api/search", searchRoute({ db: {} as never }));

describe("GET /api/search", () => {
  test("rejects a missing or oversized query and an unknown source", async () => {
    for (const qs of ["", "?q=%20%20", `?q=${"a".repeat(201)}`, "?q=x&source=reddit"]) {
      const res = await app.request(`/api/search${qs}`);
      expect(`${qs.slice(0, 20)} ${res.status}`).toBe(`${qs.slice(0, 20)} 400`);
    }
  });
});

describe("GET /api/search embedding spend", () => {
  test("only an owner's query is embedded", async () => {
    const calls: boolean[] = [];
    for (const isOwner of [false, true]) {
      let embedded = false;
      const embedder = {
        model: "fake",
        embed: async () => {
          embedded = true;
          return [[1]];
        },
      };
      const db = { transaction: async () => ({ hits: [] }) };
      const web = new Hono<SessionEnv>()
        .use("*", async (c, next) => {
          c.set("profileId", 1);
          c.set("isOwner", isOwner);
          await next();
        })
        .route("/", searchRoute({ db: db as never, embedder: embedder as never }));
      await web.request("/?q=x");
      calls.push(embedded);
    }
    expect(calls).toEqual([false, true]);
  });
});
