/**
 * Dashboard numbers (docs/stats-api.md). The job refreshes the materialized views; the reader only reads them.
 * Days and weeks are Vietnam time, weeks start on Monday.
 *
 * - `documentsToday`, `eventsToday`: documents fetched today and the distinct events they belong to.
 * - `filteredShare`: of today's documents already covered by a ranking run of the profile, the share whose event did
 *   not pass the gate (is not in `candidate_pool`); null before the first run of the day.
 * - `topics`: events that passed the profile's gate, by their highest-R topic, on the day first seen.
 * - `alertUpRate30d` and `llmCapUsd` are always null: there are no alerts and no common cost cap yet.
 */
import type { Database } from "@radard/db";
import { sql } from "drizzle-orm";

export const STATS_RANGES = ["7d", "30d", "8w", "quarter"] as const;
export type StatsRange = (typeof STATS_RANGES)[number];

/** `stats_refreshed` is last, so `refreshedAt` only moves when every view before it was refreshed. */
const VIEWS = [
  "stats_documents_daily",
  "stats_gate_daily",
  "stats_topic_daily",
  "stats_entity_daily",
  "stats_llm_daily",
  "stats_refreshed",
];
const MAX_TOPICS = 6;
const MAX_ENTITIES = 12;
const DAY_MS = 86_400_000;
const VN_OFFSET_MS = 7 * 3_600_000;

export async function refreshStats(db: Database): Promise<void> {
  for (const view of VIEWS) {
    await db.execute(sql.raw(`refresh materialized view concurrently ${view}`));
  }
}

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** Monday of the week of a day given as UTC midnight. */
const monday = (ms: number) => ms - ((new Date(ms).getUTCDay() + 6) % 7) * DAY_MS;

/** Buckets of a range ending today; `partial` marks the unfinished day or week. `quarter` is the last 13 weeks. */
export function bucketsOf(range: StatsRange, now: Date) {
  const today = Math.floor((now.getTime() + VN_OFFSET_MS) / DAY_MS) * DAY_MS;
  const bucket: "day" | "week" = range === "7d" ? "day" : "week";
  const step = bucket === "day" ? DAY_MS : 7 * DAY_MS;
  const last = bucket === "day" ? today : monday(today);
  const first =
    range === "7d"
      ? today - 6 * DAY_MS
      : range === "30d"
        ? monday(today - 29 * DAY_MS)
        : last - (range === "8w" ? 7 : 12) * step;
  const buckets: { start: string; partial: boolean }[] = [];
  for (let at = first; at <= last; at += step) {
    buckets.push({ start: isoDay(at), partial: at === last });
  }
  return { bucket, today: isoDay(today), buckets };
}

type CountRow = { id: string; bucket: number; n: number };

/** Rows of (id, bucket index, count), best ids first, as one `counts` array per id. */
function series(rows: Iterable<CountRow>, length: number): Map<number, number[]> {
  const out = new Map<number, number[]>();
  for (const r of rows) {
    const id = Number(r.id);
    const counts = out.get(id) ?? new Array<number>(length).fill(0);
    counts[Number(r.bucket)] = Number(r.n);
    out.set(id, counts);
  }
  return out;
}

export async function readStats(
  db: Database,
  q: { profileId: number; range: StatsRange; now: Date },
) {
  const { bucket, today, buckets } = bucketsOf(q.range, q.now);
  const from = buckets[0]?.start as string;
  const width = bucket === "day" ? 1 : 7;

  const [tile] = await db.execute<{
    refreshed_at: string;
    n_documents: number | null;
    n_events: number | null;
    n_judged: number | null;
    n_filtered: number | null;
    cost_usd: number | null;
  }>(sql`
    select r.refreshed_at, d.n_documents, d.n_events, g.n_judged, g.n_filtered, l.cost_usd
    from stats_refreshed r
    left join stats_documents_daily d on d.day = ${today}::date
    left join stats_gate_daily g on g.profile_id = ${q.profileId} and g.day = ${today}::date
    left join stats_llm_daily l on l.day = ${today}::date`);

  const topicRows = await db.execute<CountRow & { slug: string; name: string }>(sql`
    with per as (
      select s.topic_id as id, (s.day - ${from}::date) / ${width}::int as bucket, sum(s.n_events)::int as n
      from stats_topic_daily s
      join profile_topics pt on pt.profile_id = s.profile_id and pt.topic_id = s.topic_id
        and pt.active and pt.kind = 'include'
      where s.profile_id = ${q.profileId} and s.day between ${from}::date and ${today}::date
      group by 1, 2
    ), top as (
      select id, sum(n) as total from per group by id order by total desc, id limit ${MAX_TOPICS}
    )
    select per.id, per.bucket, per.n, coalesce(t.key, 'custom-' || t.id) as slug, t.name
    from top join per using (id) join topics t on t.id = top.id
    order by top.total desc, top.id`);

  const entityRows = await db.execute<CountRow & { type: string; name: string }>(sql`
    with per as (
      select entity_id as id, (day - ${from}::date) / ${width}::int as bucket, sum(n_events)::int as n
      from stats_entity_daily
      where day between ${from}::date and ${today}::date
      group by 1, 2
    ), top as (
      select id, sum(n) as total from per group by id order by total desc, id limit ${MAX_ENTITIES}
    )
    select per.id, per.bucket, per.n, e.type, e.canonical_name as name
    from top join per using (id) join entities e on e.id = top.id
    order by top.total desc, top.id`);

  const topicCounts = series([...topicRows] as CountRow[], buckets.length);
  const entityCounts = series([...entityRows] as CountRow[], buckets.length);
  const topicInfo = new Map([...topicRows].map((r) => [Number(r.id), r]));
  const entityInfo = new Map([...entityRows].map((r) => [Number(r.id), r]));

  const documentsToday = Number(tile?.n_documents ?? 0);
  const eventsToday = Number(tile?.n_events ?? 0);
  const judged = Number(tile?.n_judged ?? 0);

  return {
    range: q.range,
    bucket,
    refreshedAt: new Date(tile?.refreshed_at as string).toISOString(),
    tiles: {
      documentsToday,
      filteredShare: judged ? Number(tile?.n_filtered) / judged : null,
      eventsToday,
      compression: eventsToday ? Math.round((documentsToday / eventsToday) * 10) / 10 : null,
      alertUpRate30d: null,
      llmCostTodayUsd: Number(tile?.cost_usd ?? 0),
      llmCapUsd: null,
    },
    buckets,
    topics: [...topicCounts].map(([id, counts]) => ({
      slug: topicInfo.get(id)?.slug as string,
      name: topicInfo.get(id)?.name as string,
      counts,
    })),
    entities: [...entityCounts].map(([id, counts]) => ({
      id,
      name: entityInfo.get(id)?.name as string,
      type: entityInfo.get(id)?.type as string,
      counts,
    })),
  };
}
