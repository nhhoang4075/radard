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
