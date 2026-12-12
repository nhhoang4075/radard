/**
 * Dashboard API (docs/stats-api.md). Mounted AFTER `sessionMiddleware`; owners only. Topics follow the session profile.
 *
 *   GET /api/stats?range=7d|30d|8w|quarter → 200 · 400 bad_request
 */
import type { Database } from "@radard/db";
import { Hono } from "hono";
import { z } from "zod";
import { readStats, STATS_RANGES } from "../../jobs/stats.ts";
import { ownerOnly } from "../middleware/owner-only.ts";
import type { SessionEnv } from "../middleware/session.ts";

const query = z.object({ range: z.enum(STATS_RANGES).default("8w") });

export function statsRoute(deps: { db: Database; now?: () => Date }) {
  const now = deps.now ?? (() => new Date());
  return new Hono<SessionEnv>().use("*", ownerOnly()).get("/", async (c) => {
    const p = query.safeParse(c.req.query());
    if (!p.success) return c.json({ error: "bad_request" }, 400);
    return c.json(
      await readStats(deps.db, { profileId: c.get("profileId"), range: p.data.range, now: now() }),
    );
  });
}
