/**
 * Engine page API (docs/engine-api.md). Mounted AFTER `sessionMiddleware`; owners only. Read-only.
 *
 *   GET /api/engine?date=YYYY-MM-DD → 200 · 400 bad_request
 */
import type { Database } from "@radard/db";
import { Hono } from "hono";
import { z } from "zod";
import { readEngine } from "../../jobs/engine.ts";
import { ownerOnly } from "../middleware/owner-only.ts";
import type { SessionEnv } from "../middleware/session.ts";

const query = z.object({ date: z.iso.date().optional() });

export function engineRoute(deps: { db: Database; now?: () => Date; knowledgeEnabled?: boolean }) {
  const now = deps.now ?? (() => new Date());
  return new Hono<SessionEnv>().use("*", ownerOnly()).get("/", async (c) => {
    const p = query.safeParse(c.req.query());
    if (!p.success) return c.json({ error: "bad_request" }, 400);
    return c.json(
      await readEngine(deps.db, {
        profileId: c.get("profileId"),
        date: p.data.date,
        now: now(),
        knowledgeEnabled: deps.knowledgeEnabled ?? false,
      }),
    );
  });
}
