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
