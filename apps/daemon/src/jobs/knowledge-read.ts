/**
 * Read side of the knowledge model, stage A (docs/knowledge-api.md). Read-only; every read follows `merged_into`.
 * A merged cluster counts one mention per document. Entities without any mention are not exposed (they have no
 * `firstSeenAt`). Mentions are grouped by the document's current event (`event_documents`), because
 * `mentions.event_id` can be stale after `events rebuild`.
 */
import { type EntityType, normalizeName } from "@radard/core";
import type { Database } from "@radard/db";
import { type SQL, sql } from "drizzle-orm";
import { bigints, clusterOf, rootsOf } from "./knowledge-registry.ts";

export const ENTITY_PAGE_SIZE = 30;
/** Bounds of one detail response: newest events, mentions per event (strongest roles first), aliases. */
export const MAX_ENTITY_EVENTS = 100;
export const MAX_EVENT_MENTIONS = 50;
const MAX_ALIASES = 100;
const MAX_ITEM_ENTITIES = 20;

export interface EntityRef {
  id: number;
  type: EntityType;
  name: string;
}
export interface EntitySummary extends EntityRef {
  status: "temp" | "official";
  firstSeenAt: string;
  mentionCount: number;
  sourceCount: number;
}
export interface Mention {
  documentId: number;
  role: "official" | "technical" | "press" | "community" | "aggregator";
  stance: "supportive" | "neutral" | "skeptical" | null;
  sourceName: string;
  title: string;
  url: string;
  quote: string | null;
  publishedAt: string;
}
export interface EntityEvent {
  eventId: number;
  title: string;
  /** Event kinds are not stored in stage A. */
  kind: null;
  occurredAt: string;
  mentions: Mention[];
}
export interface EntityDetail extends EntitySummary {
  aliases: string[];
  events: EntityEvent[];
}

const iso = (v: unknown) => new Date(v as string).toISOString();

/** Lowercase text without Vietnamese or other combining marks; must match `foldSql`. */
const fold = (s: string) =>
  s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replaceAll("đ", "d");
const foldSql = (v: SQL) =>
  sql`replace(regexp_replace(normalize(lower(${v}), NFD), ${"[̀-ͯ]"}, '', 'g'), 'đ', 'd')`;

type SummaryRow = {
  id: string;
  type: EntityType;
  canonical_name: string;
  status: "temp" | "official";
  first_seen: string;
  mention_count: string;
  source_count: string;
};

const summaryOf = (r: SummaryRow): EntitySummary => ({
  id: Number(r.id),
  type: r.type,
  name: r.canonical_name,
  status: r.status,
  firstSeenAt: iso(r.first_seen),
  mentionCount: Number(r.mention_count),
  sourceCount: Number(r.source_count),
});

/** Summaries of the roots matching `where` (over `e` and `s`), most mentioned first. */
async function summaries(
  db: Database,
  rootFilter: SQL,
  where: SQL,
  limit: number,
): Promise<EntitySummary[]> {
  const rows = await db.execute<SummaryRow>(sql`
    with recursive down(root, id) as (
      select id, id from entities where merged_into is null and ${rootFilter}
      union all
      select down.root, c.id from entities c join down on c.merged_into = down.id
    ),
    s as (
      select down.root, count(distinct m.document_id) as mention_count,
        count(distinct d.source_id) as source_count,
        min(coalesce(d.published_at, d.fetched_at)) as first_seen
      from down
      join mentions m on m.entity_id = down.id
      join documents d on d.id = m.document_id
      group by down.root
    )
    select e.id, e.type, e.canonical_name, e.status, s.first_seen, s.mention_count, s.source_count
    from s join entities e on e.id = s.root
    where ${where}
    order by s.mention_count desc, e.id desc
    limit ${limit}`);
  return [...rows].map((r) => summaryOf(r as SummaryRow));
}

export interface EntityCursor {
  mentionCount: number;
  id: number;
}

/** One page of entities; `q` matches the canonical name or any alias of the cluster, with or without diacritics. */
export interface RisingEntity {
  id: number;
  type: EntityType;
  name: string;
  mentions7d: number;
  mentionsPrev7d: number;
}

/**
 * Overview above the entity list: size of the registry, what moved in the last 7 days and how fresh it is. A mention
 * counts once per document, dated by the document, like the list and the map. Merged entities count under their target.
 */
export async function entityCounts(db: Database, now: Date = new Date()) {
  const week = new Date(now.getTime() - 7 * 86_400_000).toISOString();
  const prev = new Date(now.getTime() - 14 * 86_400_000).toISOString();
  const rows = await db.execute<{ type: EntityType; status: string; n: number }>(sql`
    select type, status, count(*)::int as n from entities where merged_into is null group by type, status`);
  // One row per (root entity, document), with the document's date.
  const seen = sql`with recursive down(root, id) as (
      select id, id from entities where merged_into is null
      union all
      select down.root, c.id from entities c join down on c.merged_into = down.id
    ), seen as (
      select distinct down.root, m.document_id, coalesce(d.published_at, d.fetched_at) as at
      from down join mentions m on m.entity_id = down.id join documents d on d.id = m.document_id
    ), per as (
      select root, min(at) as first_at, count(*)::int as total,
        count(*) filter (where at >= ${week}::timestamptz)::int as n7,
        count(*) filter (where at >= ${prev}::timestamptz and at < ${week}::timestamptz)::int as p7
      from seen group by root
    )`;
  const [totals] = await db.execute<{ mentions: number; week: number; fresh: number }>(sql`${seen}
    select coalesce(sum(total), 0)::int as mentions, coalesce(sum(n7), 0)::int as week,
      count(*) filter (where first_at >= ${week}::timestamptz)::int as fresh
    from per`);
  const rising = await db.execute<{
    id: string;
    type: EntityType;
    name: string;
    n7: number;
    p7: number;
  }>(sql`${seen}
    select e.id, e.type, e.canonical_name as name, per.n7, per.p7
    from per join entities e on e.id = per.root
    where per.n7 > per.p7
    order by per.n7 - per.p7 desc, per.n7 desc, e.id
    limit 10`);
  const newest = await db.execute<{
    id: string;
    type: EntityType;
    name: string;
    n7: number;
  }>(sql`${seen}
    select e.id, e.type, e.canonical_name as name, per.n7
    from per join entities e on e.id = per.root
    where per.first_at >= ${week}::timestamptz
    order by per.n7 desc, e.id
    limit 10`);
  // Days of Vietnam time, oldest first; a day without a mention is 0.
  const daily = await db.execute<{ date: string; mentions: number }>(sql`${seen}
    select to_char(day, 'YYYY-MM-DD') as date, count(seen.root)::int as mentions
    from generate_series(
      (${now.toISOString()}::timestamptz at time zone 'Asia/Ho_Chi_Minh')::date - 27,
      (${now.toISOString()}::timestamptz at time zone 'Asia/Ho_Chi_Minh')::date,
      interval '1 day'
    ) as day
    left join seen on (seen.at at time zone 'Asia/Ho_Chi_Minh')::date = day::date
    group by day order by day`);
  const [done] = await db.execute<{ events: number; last_at: string | null }>(sql`
    select count(*)::int as events, max(at) as last_at from knowledge_extractions`);

  const byType: Partial<Record<EntityType, number>> = {};
  let total = 0;
  let official = 0;
  for (const r of Array.from(rows) as { type: EntityType; status: string; n: number }[]) {
    byType[r.type] = (byType[r.type] ?? 0) + r.n;
    total += r.n;
    if (r.status === "official") official += r.n;
  }
  return {
    total,
    official,
    temp: total - official,
    byType,
    mentions: totals?.mentions ?? 0,
    mentions7d: totals?.week ?? 0,
    new7d: totals?.fresh ?? 0,
    rising: Array.from(
      rising,
      (r): RisingEntity => ({
        id: Number(r.id),
        type: r.type,
        name: r.name,
        mentions7d: r.n7,
        mentionsPrev7d: r.p7,
      }),
    ),
    newest: Array.from(newest, (r) => ({
      id: Number(r.id),
      type: r.type,
      name: r.name,
      mentions7d: r.n7,
    })),
    daily: Array.from(daily, (r) => ({ date: r.date, mentions: r.mentions })),
    extractedEvents: done?.events ?? 0,
    lastExtractedAt: done?.last_at ? new Date(done.last_at).toISOString() : null,
  };
}

export async function listEntities(
  db: Database,
  o: { q: string; type: EntityType | null; after: EntityCursor | null },
): Promise<{ items: EntitySummary[]; next: EntityCursor | null }> {
  const where = [sql`true`];
  if (o.type) where.push(sql`e.type = ${o.type}`);
  const q = fold(o.q.trim());
  if (q) {
    // Aliases are stored normalised (hyphenated), canonical names as written.
    const key = fold(normalizeName(o.q));
    const alias = key
      ? sql`or exists (
          select 1 from down join entity_aliases a on a.entity_id = down.id
          where down.root = e.id and strpos(${foldSql(sql`a.alias`)}, ${key}) > 0)`
      : sql``;
    where.push(sql`(strpos(${foldSql(sql`e.canonical_name`)}, ${q}) > 0 ${alias})`);
  }
  if (o.after) {
    where.push(
      sql`(s.mention_count, e.id) < (${o.after.mentionCount}::bigint, ${o.after.id}::bigint)`,
    );
  }
  const rows = await summaries(db, sql`true`, sql.join(where, sql` and `), ENTITY_PAGE_SIZE + 1);
  const items = rows.slice(0, ENTITY_PAGE_SIZE);
  const last = items.at(-1);
  return {
    items,
    next:
      rows.length > ENTITY_PAGE_SIZE && last
        ? { mentionCount: last.mentionCount, id: last.id }
        : null,
  };
}

type MentionRow = {
  event_id: string;
  event_title: string;
  occurred_at: string;
  document_id: string;
  role: Mention["role"];
  stance: Mention["stance"];
  span: string;
  source_name: string;
  title: string | null;
  url: string;
  published_at: string;
};

async function eventsOf(db: Database, ids: number[]): Promise<EntityEvent[]> {
  const rows = await db.execute<MentionRow>(sql`
    with picked as (
      select distinct on (m.document_id) m.document_id, m.role, m.stance, m.span, ed.event_id
      from mentions m join event_documents ed on ed.document_id = m.document_id
      where m.entity_id = any(${bigints(ids)})
      order by m.document_id, m.confidence desc, m.id
    ),
    ev as (
      select id, title, first_seen_at from events
      where id in (select event_id from picked)
      order by first_seen_at desc, id desc
      limit ${MAX_ENTITY_EVENTS}
    ),
    ranked as (
      select ev.id as event_id, ev.title as event_title, ev.first_seen_at as occurred_at,
        p.document_id, p.role, p.stance, p.span, src.name as source_name, d.title, d.url,
        coalesce(d.published_at, d.fetched_at) as published_at,
        row_number() over (
          partition by ev.id
          order by array_position(array['official', 'technical', 'press', 'community', 'aggregator'], p.role),
            coalesce(d.published_at, d.fetched_at), d.id
        ) as rn
      from picked p
      join ev on ev.id = p.event_id
      join documents d on d.id = p.document_id
      join sources src on src.id = d.source_id
    )
    select * from ranked where rn <= ${MAX_EVENT_MENTIONS}
    order by occurred_at desc, event_id desc, rn`);
  const events = new Map<number, EntityEvent>();
  for (const r of rows) {
    const eventId = Number(r.event_id);
    let event = events.get(eventId);
    if (!event) {
      event = {
        eventId,
        title: r.event_title,
        kind: null,
        occurredAt: iso(r.occurred_at),
        mentions: [],
      };
      events.set(eventId, event);
    }
    event.mentions.push({
      documentId: Number(r.document_id),
      role: r.role,
      stance: r.stance,
      sourceName: r.source_name,
      title: r.title ?? r.url,
      url: r.url,
      quote: r.span || null,
      publishedAt: iso(r.published_at),
    });
  }
  return [...events.values()];
}

/** The entity, or its merge target; null when unknown. */
export async function entityDetail(db: Database, id: number): Promise<EntityDetail | null> {
  const root = (await rootsOf(db, [id])).get(id);
  if (root === undefined) return null;
  const [summary] = await summaries(db, sql`id = ${root}`, sql`true`, 1);
  if (!summary) return null;
  const ids = await clusterOf(db, root);
  const aliases = await db.execute<{ alias: string }>(sql`
    select distinct alias from entity_aliases where entity_id = any(${bigints(ids)})
    order by alias limit ${MAX_ALIASES}`);
  return { ...summary, aliases: [...aliases].map((r) => r.alias), events: await eventsOf(db, ids) };
}

/** Entities mentioned by the documents of the profile's feed items, most mentioned in the item first. */
export async function entitiesOfFeedItems(
  db: Database,
  profileId: number,
  feedItemIds: readonly number[],
): Promise<Map<number, EntityRef[]>> {
  const out = new Map<number, EntityRef[]>();
  if (feedItemIds.length === 0) return out;
  const hits = [
    ...(await db.execute<{ item_id: string; entity_id: string; document_id: string }>(sql`
      select f.id as item_id, m.entity_id, m.document_id
      from feed_items f join mentions m on m.document_id = any(f.document_ids)
      where f.profile_id = ${profileId} and f.id = any(${bigints(feedItemIds)})`)),
  ];
  if (hits.length === 0) return out;
  const roots = await rootsOf(db, [...new Set(hits.map((h) => Number(h.entity_id)))]);
  const found = await db.execute<{ id: string; type: EntityType; canonical_name: string }>(sql`
    select id, type, canonical_name from entities
    where id = any(${bigints([...new Set(roots.values())])})`);
  const refs = new Map(
    [...found].map((e) => [
      Number(e.id),
      { id: Number(e.id), type: e.type, name: e.canonical_name },
    ]),
  );
  /** item → root → documents mentioning it. */
  const items = new Map<number, Map<number, Set<string>>>();
  for (const h of hits) {
    const root = roots.get(Number(h.entity_id));
    if (root === undefined) continue;
    const item = items.get(Number(h.item_id)) ?? new Map<number, Set<string>>();
    items.set(Number(h.item_id), item.set(root, (item.get(root) ?? new Set()).add(h.document_id)));
  }
  for (const [itemId, item] of items) {
    const ordered = [...item].sort((a, b) => b[1].size - a[1].size || a[0] - b[0]);
    out.set(
      itemId,
      ordered.slice(0, MAX_ITEM_ENTITIES).flatMap(([root]) => refs.get(root) ?? []),
    );
  }
  return out;
}

export const MAP_DAYS = 7;
const MAX_MAP_NODES = 60;
const MAX_MAP_EDGES = 200;
const MAX_EDGE_STORIES = 20;

export interface MapNode extends EntityRef {
  mentions: number;
}
/** Two entities mentioned in the same events. A co-mention, not a typed relation (those are stage B). */
export interface MapEdge {
  a: number;
  b: number;
  stories: string[];
}

/** Most mentioned entities of the last `days` days and the events they share. */
export async function entityMap(
  db: Database,
  opts: { days?: number; now?: Date } = {},
): Promise<{ nodes: MapNode[]; edges: MapEdge[] }> {
  const since = new Date(
    (opts.now ?? new Date()).getTime() - (opts.days ?? MAP_DAYS) * 86_400_000,
  ).toISOString();
  // Roots of merged entities, then one row per (root, current event of the mentioning document).
  const base = sql`with recursive up(id, cur) as (
      select id, id from entities
      union all
      select up.id, e.merged_into from up join entities e on e.id = up.cur where e.merged_into is not null
    ), root as (
      select up.id, up.cur as root from up join entities e on e.id = up.cur where e.merged_into is null
    ), seen as (
      select distinct r.root, ed.event_id, m.document_id
      from mentions m
      join root r on r.id = m.entity_id
      join documents d on d.id = m.document_id
      join event_documents ed on ed.document_id = m.document_id
      where coalesce(d.published_at, d.fetched_at) >= ${since}::timestamptz
    ), top as (
      select root, count(distinct document_id) as n from seen
      group by root order by n desc, root limit ${MAX_MAP_NODES}
    )`;
  const nodeRows = (await db.execute(sql`${base}
    select t.root as id, t.n, e.type, e.canonical_name
    from top t join entities e on e.id = t.root order by t.n desc, t.root`)) as unknown as {
    id: string;
    n: string;
    type: EntityType;
    canonical_name: string;
  }[];
  const edgeRows = (await db.execute(sql`${base}
    , pair as (
      select distinct x.root as a, y.root as b, x.event_id
      from seen x join seen y on y.event_id = x.event_id and x.root < y.root
      where x.root in (select root from top) and y.root in (select root from top)
    )
    select p.a, p.b, (array_agg(ev.title order by ev.id desc))[1:${sql.raw(String(MAX_EDGE_STORIES))}] as stories
    from pair p join events ev on ev.id = p.event_id
    group by p.a, p.b order by count(*) desc, p.a, p.b limit ${MAX_MAP_EDGES}`)) as unknown as {
    a: string;
    b: string;
    stories: string[];
  }[];
  return {
    nodes: [...nodeRows].map((r) => ({
      id: Number(r.id),
      type: r.type,
      name: r.canonical_name,
      mentions: Number(r.n),
    })),
    edges: [...edgeRows].map((r) => ({ a: Number(r.a), b: Number(r.b), stories: r.stories })),
  };
}
