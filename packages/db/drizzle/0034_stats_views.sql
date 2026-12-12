-- Dashboard materialized views (screen 6, docs/stats-api.md), refreshed every 15 minutes by the `stats_refresh` job.
-- Created WITH DATA so they are readable right after migration; each has a unique index for REFRESH CONCURRENTLY.
-- Days are Vietnam calendar days. Only the last 120 days are kept (the longest range is 13 weeks).

CREATE MATERIALIZED VIEW "stats_documents_daily" AS
SELECT (fetched_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS day,
  count(*)::int AS n_documents,
  count(DISTINCT ed.event_id)::int AS n_events
FROM documents d
LEFT JOIN event_documents ed ON ed.document_id = d.id
WHERE d.fetched_at >= now() - interval '120 days'
GROUP BY 1;--> statement-breakpoint
CREATE UNIQUE INDEX "stats_documents_daily_uq" ON "stats_documents_daily" (day);--> statement-breakpoint

-- Gate share of the last two days. A day's document is judged once a ranking run of that day covers it (fetched before
-- the run's period_end); it passed when its event is in candidate_pool (every event that passed the gate is).
CREATE MATERIALIZED VIEW "stats_gate_daily" AS
WITH runs AS (
  SELECT profile_id, (period_end AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS day, max(period_end) AS last_end
  FROM candidate_pool
  WHERE period_end >= now() - interval '3 days'
  GROUP BY 1, 2
), passed AS (
  SELECT DISTINCT profile_id, (period_end AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS day, event_id
  FROM candidate_pool
  WHERE period_end >= now() - interval '3 days'
)
SELECT r.profile_id, r.day,
  count(*)::int AS n_judged,
  count(*) FILTER (WHERE p.event_id IS NULL)::int AS n_filtered
FROM runs r
JOIN documents d ON d.fetched_at >= (r.day::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh') AND d.fetched_at < r.last_end
JOIN event_documents ed ON ed.document_id = d.id
LEFT JOIN passed p ON p.profile_id = r.profile_id AND p.day = r.day AND p.event_id = ed.event_id
GROUP BY 1, 2;--> statement-breakpoint
CREATE UNIQUE INDEX "stats_gate_daily_uq" ON "stats_gate_daily" (profile_id, day);--> statement-breakpoint

-- Events per topic: only events that passed the profile's gate (candidate_pool), each counted once, on the day it was
-- first seen. Its topic is the one with the highest R, as in packages/core/src/ranking.ts (`relevanceOf`,
-- `blendBaseline` with BLEND_K = 1000, `normalize`).
CREATE MATERIALIZED VIEW "stats_topic_daily" AS
WITH pool AS (
  SELECT DISTINCT c.profile_id, c.event_id, (e.first_seen_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS day
  FROM candidate_pool c
  JOIN events e ON e.id = c.event_id
  WHERE e.first_seen_at >= now() - interval '120 days'
), scored AS (
  SELECT p.profile_id, p.event_id, p.day, s.topic_id, s.score, pt.id AS selection_id,
    CASE
      WHEN own.n IS NULL THEN glob.median
      WHEN glob.n IS NULL THEN own.median
      ELSE (own.n::float8 / (own.n + 1000)) * own.median + (1 - own.n::float8 / (own.n + 1000)) * glob.median
    END AS median,
    CASE
      WHEN own.n IS NULL THEN glob.p999
      WHEN glob.n IS NULL THEN own.p999
      ELSE (own.n::float8 / (own.n + 1000)) * own.p999 + (1 - own.n::float8 / (own.n + 1000)) * glob.p999
    END AS p999
  FROM pool p
  JOIN event_documents ed ON ed.event_id = p.event_id
  JOIN documents d ON d.id = ed.document_id AND (d.meta->>'suspicious') IS DISTINCT FROM 'true'
  JOIN profile_topics pt ON pt.profile_id = p.profile_id AND pt.active AND pt.kind = 'include'
  JOIN doc_topic_scores s ON s.document_id = d.id AND s.topic_id = pt.topic_id
  LEFT JOIN baselines own ON own.metric = 'relevance' AND own.source_id = d.source_id AND own.topic_id = s.topic_id
  LEFT JOIN baselines glob ON glob.metric = 'relevance' AND glob.source_id IS NULL AND glob.topic_id = s.topic_id
  WHERE own.n IS NOT NULL OR glob.n IS NOT NULL
), best AS (
  SELECT DISTINCT ON (profile_id, event_id) profile_id, day, topic_id
  FROM scored
  ORDER BY profile_id, event_id,
    CASE
      WHEN p999 - median > 0 THEN least(1, greatest(0, (score - median) / (p999 - median)))
      WHEN score > median THEN 1
      ELSE 0
    END DESC,
    selection_id
)
SELECT profile_id, day, topic_id, count(*)::int AS n_events
FROM best
GROUP BY 1, 2, 3;--> statement-breakpoint
CREATE UNIQUE INDEX "stats_topic_daily_uq" ON "stats_topic_daily" (profile_id, day, topic_id);--> statement-breakpoint

-- Events per entity (merged entities resolved to their root; the document's current event), by first-seen day.
CREATE MATERIALIZED VIEW "stats_entity_daily" AS
WITH RECURSIVE tree(id, root) AS (
  SELECT id, id FROM entities WHERE merged_into IS NULL
  UNION ALL
  SELECT e.id, t.root FROM entities e JOIN tree t ON e.merged_into = t.id
)
SELECT (ev.first_seen_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS day, t.root AS entity_id,
  count(DISTINCT ev.id)::int AS n_events
FROM mentions m
JOIN tree t ON t.id = m.entity_id
JOIN event_documents ed ON ed.document_id = m.document_id
JOIN events ev ON ev.id = ed.event_id
WHERE ev.first_seen_at >= now() - interval '120 days'
GROUP BY 1, 2;--> statement-breakpoint
CREATE UNIQUE INDEX "stats_entity_daily_uq" ON "stats_entity_daily" (day, entity_id);--> statement-breakpoint

CREATE MATERIALIZED VIEW "stats_llm_daily" AS
SELECT (at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS day, sum(cost_usd)::float8 AS cost_usd
FROM llm_calls
WHERE at >= now() - interval '120 days'
GROUP BY 1;--> statement-breakpoint
CREATE UNIQUE INDEX "stats_llm_daily_uq" ON "stats_llm_daily" (day);--> statement-breakpoint

CREATE MATERIALIZED VIEW "stats_refreshed" AS SELECT 1 AS id, now() AS refreshed_at;--> statement-breakpoint
CREATE UNIQUE INDEX "stats_refreshed_uq" ON "stats_refreshed" (id);
