/**
 * The only writer of the knowledge tables (`entities`, `entity_aliases`, `entity_merges`, `mentions`): entity
 * resolution against the registry, mention writes, merge and split. Every read follows `merged_into`.
 */
import {
  aliasesOf,
  type EmbeddingProvider,
  type EntityType,
  LINK_CONFIDENCE,
  type LlmProvider,
  longestAliasIn,
  type NameHit,
  normalizeName,
  type ParsedName,
  parseChoice,
  parseName,
  RESOLVE_SYSTEM,
  resolveName,
  resolvePrompt,
  shuffled,
  splitAlias,
} from "@radard/core";
import { type Database, entities, entityAliases, entityMerges, mentions } from "@radard/db";
import { and, count, eq, inArray, sql } from "drizzle-orm";

export type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
export type Conn = Database | Tx;

const LOCK_KEY = 7_302_419;
const NEIGHBOURS = 20;

/** Serializes registry writers (worker job and CLI) until the transaction ends. */
export async function lockRegistry(tx: Tx): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(${LOCK_KEY})`);
}

export const bigints = (ids: readonly number[]) => sql`${`{${ids.join(",")}}`}::bigint[]`;

/** Entity id → the entity it redirects to (itself when never merged). */
export async function rootsOf(db: Conn, ids: readonly number[]): Promise<Map<number, number>> {
  if (ids.length === 0) return new Map();
  const rows = await db.execute<{ id: string; root: string }>(sql`
    with recursive up(id, cur) as (
      select id, id from entities where id = any(${bigints(ids)})
      union all
      select up.id, e.merged_into from up join entities e on e.id = up.cur where e.merged_into is not null
    )
    select up.id, up.cur as root from up join entities e on e.id = up.cur where e.merged_into is null`);
  return new Map([...rows].map((r) => [Number(r.id), Number(r.root)]));
}

/** `id` and every entity merged into it, directly or through others. */
export async function clusterOf(db: Conn, id: number): Promise<number[]> {
  const rows = await db.execute<{ id: string }>(sql`
    with recursive down(id) as (
      select id from entities where id = ${id}
      union all
      select e.id from entities e join down on e.merged_into = down.id
    )
    select id from down`);
  return [...rows].map((r) => Number(r.id));
}

interface RawHit {
  entityId: number;
  key: string;
  similarity: number;
  cosine?: number;
}

/** Turns raw matches into hits: follows redirects, keeps the roots of this type and adds their organisations. */
async function toHits(db: Conn, type: EntityType, raw: readonly RawHit[]): Promise<NameHit[]> {
  if (raw.length === 0) return [];
  const roots = await rootsOf(db, [...new Set(raw.map((r) => r.entityId))]);
  const rootIds = [...new Set(roots.values())];
  const typed = await db
    .select({ id: entities.id })
    .from(entities)
    .where(and(inArray(entities.id, rootIds), eq(entities.type, type)));
  const orgs = new Map<number, string[]>();
  const held = new Map<number, number>();
  for (const { id } of typed) {
    const cluster = await clusterOf(db, id);
    const rows = await db
      .select({ alias: entityAliases.alias })
      .from(entityAliases)
      .where(inArray(entityAliases.entityId, cluster));
    orgs.set(id, [...new Set(rows.flatMap((r) => splitAlias(r.alias).org ?? []))]);
    const [row] = await db
      .select({ n: count() })
      .from(mentions)
      .where(inArray(mentions.entityId, cluster));
    held.set(id, Number(row?.n ?? 0));
  }
  return raw.flatMap((r) => {
    const rootId = roots.get(r.entityId);
    const known = rootId === undefined ? undefined : orgs.get(rootId);
    return rootId === undefined || !known
      ? []
      : [{ ...r, rootId, orgs: known, mentions: held.get(rootId) ?? 0 }];
  });
}

/** Exact and trigram-similar aliases of the name. */
export async function nameHits(db: Conn, p: ParsedName): Promise<NameHit[]> {
  const exact = sql.join(
    aliasesOf(p).map((a) => sql`${a}`),
    sql`, `,
  );
  const rows = await db.execute<{ entity_id: string; alias: string; similarity: number }>(sql`
    select a.entity_id, a.alias,
      similarity(regexp_replace(a.alias, '^[^/]*/', ''), ${p.key}) as similarity
    from entity_aliases a
    join entities e on e.id = a.entity_id
    where a.alias in (${exact}) or a.alias % ${p.key}
    order by (a.alias in (${exact})) desc, similarity desc
    limit 50`);
  return toHits(
    db,
    p.type,
    [...rows].map((r) => ({
      entityId: Number(r.entity_id),
      key: splitAlias(r.alias).key,
      similarity: Number(r.similarity),
    })),
  );
}

const vectorLiteral = (v: readonly number[]) => sql`${`[${v.join(",")}]`}::halfvec`;

/** Nearest entities of the same type by name embedding (grey-zone candidates only). */
async function embeddingHits(
  db: Conn,
  p: ParsedName,
  vector: readonly number[],
  model: string,
): Promise<NameHit[]> {
  const rows = await db.execute<{ id: string; canonical_name: string; cosine: number }>(sql`
    select id, canonical_name, 1 - (embedding <=> ${vectorLiteral(vector)}) as cosine
    from entities
    where type = ${p.type} and embedding is not null and embedding_model = ${model}
    order by embedding <=> ${vectorLiteral(vector)}
    limit ${NEIGHBOURS}`);
  return toHits(
    db,
    p.type,
    [...rows].map((r) => ({
      entityId: Number(r.id),
      key: parseName(r.canonical_name, p.type).key,
      similarity: 0,
      cosine: Number(r.cosine),
    })),
  );
}

export interface ResolveDeps {
  /** Grey-zone judge; null: an ambiguous name becomes a temp entity (a split is easier to undo than a merge). */
  llm: LlmProvider | null;
  embedder: EmbeddingProvider | null;
  /** Grey-zone calls left in this run. */
  budget: { resolveCalls: number };
  random?: () => number;
}

export interface MentionName {
  name: string;
  type: EntityType;
  org: string | null;
  context: string;
  /** False: only link to an existing entity (people named by technical sources only). */
  canCreate: boolean;
}

export interface Resolved {
  entityId: number;
  rootId: number;
  confidence: number;
  created: boolean;
}

/** The surface name without its organisation prefix. */
/** The text embedded for a mention; the extraction job pre-embeds these in one call per batch. */
export const mentionEmbedText = (name: string, type: EntityType, org: string | null) =>
  `${displayName(name, parseName(name, type, org))} (${type})`;

const displayName = (name: string, p: ParsedName) =>
  // When `parseName` took an `org/` prefix off, the key is no longer the whole name.
  normalizeName(name).replaceAll("/", "-") === p.key
    ? name.trim()
    : (name.split("/").at(-1) as string).trim();

async function addAliases(db: Conn, entityId: number, aliases: string[], source: string) {
  await db
    .insert(entityAliases)
    .values(aliases.map((alias) => ({ entityId, alias, source })))
    .onConflictDoNothing();
}

async function askLlm(
  db: Conn,
  deps: ResolveDeps,
  m: MentionName,
  p: ParsedName,
  candidates: NameHit[],
): Promise<NameHit | null> {
  if (!deps.llm || deps.budget.resolveCalls <= 0) return null;
  deps.budget.resolveCalls--;
  const list = shuffled(candidates, deps.random);
  const names = await db
    .select({ id: entities.id, name: entities.canonicalName })
    .from(entities)
    .where(
      inArray(
        entities.id,
        list.map((c) => c.rootId),
      ),
    );
  const reply = await deps.llm.generateText({
    task: "entity_resolve",
    system: RESOLVE_SYSTEM,
    prompt: resolvePrompt(
      { name: m.name, type: m.type, org: p.org, context: m.context },
      list.map((c) => ({
        name: names.find((n) => n.id === c.rootId)?.name ?? c.key,
        orgs: c.orgs,
      })),
    ),
    maxOutputTokens: 100,
    temperature: 0,
    thinking: false,
  });
  return list[parseChoice(reply, list.length) - 1] ?? null;
}

/**
 * Resolves one name, cheap steps first; creates a temp entity when nothing matches. Null: nothing matched and the
 * mention may not create an entity. A failing model call throws (the caller rolls the event back and retries later).
 */
export async function resolveMention(
  db: Conn,
  deps: ResolveDeps,
  m: MentionName,
): Promise<Resolved | null> {
  const p = parseName(m.name, m.type, m.org);
  const hits = await nameHits(db, p);
  let res = resolveName(p, hits);
  let vector: number[] | null = null;
  if (res.kind !== "link" && deps.embedder) {
    [vector = null] = await deps.embedder.embed(
      [mentionEmbedText(m.name, m.type, m.org)],
      "entity_embed",
    );
    if (vector) {
      res = resolveName(p, [...hits, ...(await embeddingHits(db, p, vector, deps.embedder.model))]);
    }
  }
  let link =
    res.kind === "link" ? { hit: res.hit, via: res.via as "exact" | "trigram" | "llm" } : null;
  if (res.kind === "ask") {
    const hit = await askLlm(db, deps, m, p, res.candidates);
    if (hit) link = { hit, via: "llm" };
  }
  if (link) {
    const { hit, via } = link;
    // Never teach an entity a second organisation: only the bare name then.
    const otherOrg = p.org !== null && hit.orgs.length > 0 && !hit.orgs.includes(p.org);
    await addAliases(
      db,
      hit.entityId,
      otherOrg ? [p.key] : aliasesOf(p),
      via === "exact" ? "extract" : via,
    );
    return {
      entityId: hit.entityId,
      rootId: hit.rootId,
      confidence: LINK_CONFIDENCE[via],
      created: false,
    };
  }
  if (!m.canCreate) return null;
  const [row] = await db
    .insert(entities)
    .values({
      type: m.type,
      canonicalName: displayName(m.name, p),
      embedding: vector,
      embeddingModel: vector ? (deps.embedder?.model ?? null) : null,
    })
    .returning({ id: entities.id });
  if (!row) throw new Error("không tạo được thực thể");
  await addAliases(db, row.id, aliasesOf(p), "extract");
  return { entityId: row.id, rootId: row.id, confidence: LINK_CONFIDENCE.new, created: true };
}

/** Official with an official or technical mention, or mentions from two sources; computed over the merged cluster. */
export async function refreshStatus(db: Conn, rootId: number): Promise<void> {
  const ids = await clusterOf(db, rootId);
  if (ids.length === 0) return;
  const [row] = await db.execute<{ strong: boolean | null; sources: string }>(sql`
    select bool_or(m.role in ('official', 'technical')) as strong, count(distinct d.source_id) as sources
    from mentions m join documents d on d.id = m.document_id
    where m.entity_id = any(${bigints(ids)})`);
  const official = row?.strong === true || Number(row?.sources ?? 0) >= 2;
  await db
    .update(entities)
    .set({ status: official ? "official" : "temp" })
    .where(inArray(entities.id, ids));
}

export type NewMention = typeof mentions.$inferInsert;

/** One row per (document, entity): a later extraction (after `events rebuild`) replaces it. */
export async function writeMention(db: Conn, row: NewMention): Promise<void> {
  const { documentId: _d, entityId: _e, ...set } = row;
  await db
    .insert(mentions)
    .values(row)
    .onConflictDoUpdate({ target: [mentions.documentId, mentions.entityId], set });
}

async function entityById(db: Conn, id: number) {
  const [row] = await db
    .select({ id: entities.id, mergedInto: entities.mergedInto })
    .from(entities)
    .where(eq(entities.id, id));
  if (!row) throw new Error(`không có thực thể ${id}`);
  return row;
}

/** Merges `from` into `into` (or into whatever `into` was merged into): a redirect plus a log row. */
export async function mergeEntities(
  db: Database,
  from: number,
  into: number,
  reason: string,
  by: string,
): Promise<number> {
  return db.transaction(async (tx) => {
    await lockRegistry(tx);
    const source = await entityById(tx, from);
    await entityById(tx, into);
    if (source.mergedInto !== null)
      throw new Error(`thực thể ${from} đã được gộp vào ${source.mergedInto}, tách trước`);
    const target = (await rootsOf(tx, [into])).get(into) as number;
    if (target === from) throw new Error("không gộp thực thể vào chính nó");
    await tx.update(entities).set({ mergedInto: target }).where(eq(entities.id, from));
    await tx.insert(entityMerges).values({ fromId: from, intoId: target, reason, by });
    await refreshStatus(tx, target);
    return target;
  });
}

async function aliasRows(db: Conn, ids: number[]) {
  return db.select().from(entityAliases).where(inArray(entityAliases.entityId, ids));
}

/** The entity of one side whose alias gives the longest whole-name match in the quote. */
function bestIn(span: string, rows: readonly { entityId: number; alias: string }[]) {
  let best = { entityId: 0, length: 0 };
  for (const r of rows) {
    const length = longestAliasIn(span, [r.alias]);
    if (length > best.length) best = { entityId: r.entityId, length };
  }
  return best;
}

/**
 * Re-resolves the mentions of the two sides of a split, without model calls: a mention moves only when its quote names
 * the other side by a longer alias than its own side. Returns how many moved.
 */
async function reassignMentions(tx: Tx, left: number[], right: number[]): Promise<number> {
  const aliases = { left: await aliasRows(tx, left), right: await aliasRows(tx, right) };
  const rows = await tx
    .select()
    .from(mentions)
    .where(inArray(mentions.entityId, [...left, ...right]));
  let moved = 0;
  for (const m of rows) {
    const onLeft = left.includes(m.entityId);
    const own = bestIn(m.span, onLeft ? aliases.left : aliases.right);
    const other = bestIn(m.span, onLeft ? aliases.right : aliases.left);
    if (other.length <= own.length) continue;
    await tx.delete(mentions).where(eq(mentions.id, m.id));
    const { id: _id, ...rest } = m;
    await tx
      .insert(mentions)
      .values({ ...rest, entityId: other.entityId })
      .onConflictDoNothing();
    moved++;
  }
  return moved;
}

/** Reverses the merge of `id`: removes the redirect, logs the reverse row and re-resolves the affected mentions. */
export async function splitEntity(
  db: Database,
  id: number,
  reason: string,
  by: string,
): Promise<{ from: number; moved: number }> {
  return db.transaction(async (tx) => {
    await lockRegistry(tx);
    const former = (await entityById(tx, id)).mergedInto;
    if (former === null) throw new Error(`thực thể ${id} chưa được gộp, không có gì để tách`);
    await tx.update(entities).set({ mergedInto: null }).where(eq(entities.id, id));
    await tx
      .insert(entityMerges)
      .values({ fromId: former, intoId: id, reason: `tách: ${reason}`, by });
    const root = (await rootsOf(tx, [former])).get(former) as number;
    const moved = await reassignMentions(tx, await clusterOf(tx, id), await clusterOf(tx, root));
    await refreshStatus(tx, id);
    await refreshStatus(tx, root);
    return { from: former, moved };
  });
}

/** Registry size; merged entities are counted once, as their target. */
export async function knowledgeStats(db: Database) {
  const byType = await db.execute<{ type: string; status: string; n: string }>(sql`
    select type, status, count(*) as n from entities where merged_into is null
    group by type, status order by type, status`);
  const [totals] = await db.execute<Record<string, string>>(sql`
    select
      (select count(*) from entities where merged_into is not null) as merged,
      (select count(*) from entity_aliases) as aliases,
      (select count(*) from mentions) as mentions,
      (select count(*) from knowledge_extractions) as events`);
  return {
    entities: [...byType].map((r) => ({ type: r.type, status: r.status, count: Number(r.n) })),
    merged: Number(totals?.merged),
    aliases: Number(totals?.aliases),
    mentions: Number(totals?.mentions),
    extractedEvents: Number(totals?.events),
  };
}
