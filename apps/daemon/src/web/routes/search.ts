/**
 * Search page API (docs/search-api.md): the chatbot's hybrid search (full-text + vector, RRF) for any session.
 * Mounted AFTER `sessionMiddleware`.
 */
import { createLogger, type EmbeddingProvider } from "@radard/core";
import { type Database, takeQuota, userBudgetExhausted } from "@radard/db";
import { Hono } from "hono";
import { z } from "zod";
import { ChatToolError, loadEventCards, runSearch, withReadOnly } from "../../agent/tools.ts";
import type { SessionEnv } from "../middleware/session.ts";
import { createRateLimiter, type RateLimiter } from "../rate-limit.ts";

const log = createLogger("web:search");
const MAX_HITS = 20;
/** Label of the daily counter of semantic searches in `profile_quota`. */
export const SEARCH_QUOTA_KIND = "search_embed";
export const DEFAULT_SEARCH_DAILY_LIMIT = 200;
export const DEFAULT_SEARCH_BURST_PER_MINUTE = 30;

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
  /** Ceiling of user-triggered model spend per day, all profiles together; past it search is keyword-only. */
  userDailyBudgetUsd?: number;
  /** Semantic searches per profile per Vietnam day. */
  dailyLimit?: number;
  /** Requests of any kind per profile per minute. */
  burstPerMinute?: number;
  /** Replaces the default burst limiter (tests). */
  limiter?: RateLimiter;
}) {
  const now = deps.now ?? (() => new Date());
  const dailyLimit = deps.dailyLimit ?? DEFAULT_SEARCH_DAILY_LIMIT;
  const limiter =
    deps.limiter ??
    createRateLimiter({
      max: deps.burstPerMinute ?? DEFAULT_SEARCH_BURST_PER_MINUTE,
      windowMs: 60_000,
    });
  return new Hono<SessionEnv>().get("/", async (c) => {
    const p = query.safeParse(c.req.query());
    if (!p.success) return c.json({ error: "bad_request" }, 400);
    const { q, since, until, source } = p.data;
    const profileId = c.get("profileId");
    const burst = limiter.hit(profileId);
    if (!burst.ok) {
      c.header("Retry-After", String(burst.retryAfterSeconds));
      return c.json({ error: "rate_limited", retryAfterSeconds: burst.retryAfterSeconds }, 429);
    }
    try {
      // The query embedding is a paid call: it needs both a model and quota left today. Without either the search still
      // answers by keyword, so reaching the cap degrades quality but never breaks the page.
      let embedder: EmbeddingProvider | null = null;
      let limited = false;
      const globalExhausted =
        deps.userDailyBudgetUsd !== undefined &&
        (await userBudgetExhausted(deps.db, deps.userDailyBudgetUsd, now()));
      if (deps.embedder && globalExhausted) limited = true;
      else if (deps.embedder) {
        const quota = await takeQuota(deps.db, {
          profileId,
          kind: SEARCH_QUOTA_KIND,
          limit: dailyLimit,
          now: now(),
        });
        if (quota.allowed) embedder = deps.embedder;
        else limited = true;
      }
      const found = await runSearch(
        {
          db: deps.db,
          profileId,
          now,
          embedder,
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
        // `semantic`: this request was allowed to use the embedding (it still falls back to keywords if the model fails).
        // `limited`: the daily cap of semantic searches is used up, so this answer is keyword-only.
        semantic: embedder !== null,
        limited,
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
