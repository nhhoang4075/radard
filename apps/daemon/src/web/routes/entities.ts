/**
 * Knowledge read API, stage A (docs/knowledge-api.md). Mounted AFTER `sessionMiddleware`. Entities are shared by all
 * profiles, so any session may read them.
 *
 *   GET /api/entities?q=&type=&cursor=  → 200 { items[], nextCursor } · 400 bad_request | invalid_cursor
 *   GET /api/entities/summary         → 200 totals, last-7-day movement, rising, freshness
 *   GET /api/entities/map             → 200 { nodes[], edges[] } (last 7 days, co-mentions)
 *   GET /api/entities/:id               → 200 entity (a merged id returns its target) with aliases, events · 404 not_found
 */
import { ENTITY_TYPES } from "@radard/core";
import type { Database } from "@radard/db";
import { Hono } from "hono";
import { z } from "zod";
import {
  type EntityCursor,
  entityCounts,
  entityDetail,
  entityMap,
  listEntities,
} from "../../jobs/knowledge-read.ts";
import type { SessionEnv } from "../middleware/session.ts";

const query = z.object({
  q: z.string().max(100).optional(),
  type: z.enum(ENTITY_TYPES).or(z.literal("")).optional(),
  cursor: z.string().max(100).optional(),
});

const encodeCursor = (c: EntityCursor) =>
  Buffer.from(`e1:${c.mentionCount}:${c.id}`).toString("base64url");

function decodeCursor(raw: string): EntityCursor | null {
  if (!/^[A-Za-z0-9_-]+$/.test(raw)) return null;
  const m = /^e1:(\d{1,15}):(\d{1,15})$/.exec(Buffer.from(raw, "base64url").toString("utf8"));
  return m ? { mentionCount: Number(m[1]), id: Number(m[2]) } : null;
}

export function entitiesRoute(deps: { db: Database }) {
  return new Hono<SessionEnv>()
    .get("/", async (c) => {
      const p = query.safeParse(c.req.query());
      if (!p.success) return c.json({ error: "bad_request" }, 400);
      const after = p.data.cursor ? decodeCursor(p.data.cursor) : null;
      if (p.data.cursor && !after) return c.json({ error: "invalid_cursor" }, 400);
      const page = await listEntities(deps.db, {
        q: p.data.q ?? "",
        type: p.data.type || null,
        after,
      });
      return c.json({ items: page.items, nextCursor: page.next ? encodeCursor(page.next) : null });
    })
    .get("/summary", async (c) => c.json(await entityCounts(deps.db)))
    .get("/map", async (c) => c.json(await entityMap(deps.db)))
    .get("/:id", async (c) => {
      const raw = c.req.param("id");
      const entity = /^\d{1,15}$/.test(raw) ? await entityDetail(deps.db, Number(raw)) : null;
      return entity ? c.json(entity) : c.json({ error: "not_found" }, 404);
    });
}
