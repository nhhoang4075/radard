/**
 * Search page API (docs/search-api.md): the chatbot's hybrid search (full-text + vector, RRF) for any session.
 * Mounted AFTER `sessionMiddleware`.
 */
import { createLogger, type EmbeddingProvider } from "@radard/core";
import type { Database } from "@radard/db";
import { Hono } from "hono";
import { z } from "zod";
import { ChatToolError, loadEventCards, runSearch, withReadOnly } from "../../agent/tools.ts";
import type { SessionEnv } from "../middleware/session.ts";

const log = createLogger("web:search");
const MAX_HITS = 20;

const day = z.string().max(10).optional();
const query = z.object({
  q: z.string().trim().min(1).max(200),
  since: day,
  until: day,
  source: z.enum(["hn", "arxiv", "github"]).or(z.literal("")).optional(),
});

export function searchRoute(deps: {
  db: Database;
  embedder?: EmbeddingProvider | null;
  now?: () => Date;
}) {
  return new Hono<SessionEnv>().get("/", async (c) => {
    const p = query.safeParse(c.req.query());
    if (!p.success) return c.json({ error: "bad_request" }, 400);
    const { q, since, until, source } = p.data;
    try {
      const found = await runSearch(
        {
          db: deps.db,
          profileId: c.get("profileId"),
          now: deps.now ?? (() => new Date()),
          // The query embedding is a paid call with no daily cap: owners only, others get keyword ranking.
          // TODO(multi-user): add a per-profile cap or rate limit, then embed for everyone (docs/quyet-dinh.md).
          embedder: c.get("isOwner") === true ? (deps.embedder ?? null) : null,
        },
        {
          query: q,
          limit: MAX_HITS,
          ...(since ? { since } : {}),
          ...(until ? { until } : {}),
          ...(source ? { source } : {}),
        },
      );
      const cards = await withReadOnly(deps.db, (tx) =>
        loadEventCards(
          tx,
          found.hits.map((h) => h.eventId),
        ),
      );
      return c.json({
        hits: found.hits.map((h) => {
          const card = cards.get(h.eventId);
          const url = card?.url ?? "";
          return {
            eventId: h.eventId,
            title: h.title,
            date: h.date,
            source: card?.source ?? "",
            nSources: h.nSources,
            url: /^https?:\/\//i.test(url) ? url : "",
            snippet: h.snippet,
          };
        }),
      });
    } catch (err) {
      // Invalid dates and ranges come back as tool errors.
      if (err instanceof ChatToolError) return c.json({ error: "bad_request" }, 400);
      log.error("tìm kiếm lỗi", { error: err instanceof Error ? err.name : "unknown" });
      return c.json({ error: "search_failed" }, 500);
    }
  });
}
