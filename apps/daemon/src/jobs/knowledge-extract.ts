/**
 * Mention extraction (stage A): one model call per candidate_pool event, then entity resolution. An event is
 * recorded in `knowledge_extractions` in the same transaction as its mentions, so a re-run skips it; a failed event
 * is not recorded and is retried later.
 */
import {
  createLogger,
  type EmbeddingProvider,
  EXTRACT_MAX_DOCS,
  EXTRACT_SYSTEM,
  type ExtractDoc,
  type ExtractedMention,
  extractPrompt,
  type LlmProvider,
  normalizeName,
  parseExtraction,
  roleOfSource,
  stanceFor,
} from "@radard/core";
import { type Database, knowledgeExtractions } from "@radard/db";
import { eq, sql } from "drizzle-orm";
import {
  lockRegistry,
  mentionEmbedText,
  type ResolveDeps,
  refreshStatus,
  resolveMention,
  writeMention,
} from "./knowledge-registry.ts";

const log = createLogger("knowledge-extract");

/** Hard caps of model calls in one run. */
export const EXTRACT_MAX_CALLS = 400;
/** Per run; about 1.5 ambiguous names per event, so this covers a full run of EXTRACT_MAX_CALLS events. */
export const RESOLVE_MAX_CALLS = 800;
const CONCURRENCY = 8;
const MAX_OUTPUT_TOKENS = 2000;
/** Design price list of Haiku 5.5 (USD per million tokens) and output size, for the dry-run estimate only. */
const PRICE = { input: 0.1, output: 0.5, outputTokens: 150 };

interface EventDoc extends ExtractDoc {
  documentId: number;
}

export interface ExtractionDeps {
  db: Database;
  llm: LlmProvider | null;
  embedder: EmbeddingProvider | null;
  random?: () => number;
}

export interface ExtractionReport {
  /** candidate_pool events of the range not extracted yet. */
  pending: number;
  /** Extraction calls this run makes (or would make). */
  calls: number;
  /** Dry run only: extraction calls alone, without grey-zone calls and embeddings. */
  estimatedCostUsd: number | null;
  skipped: "no_key" | null;
  extracted: number;
  failed: number;
  mentions: number;
  created: number;
  resolveCalls: number;
}

/** Newest first. */
export async function pendingEventIds(db: Database, days: number): Promise<number[]> {
  const since = new Date(Date.now() - days * 86_400_000);
  const rows = await db.execute<{ event_id: string }>(sql`
    select distinct c.event_id from candidate_pool c
    join events e on e.id = c.event_id
    where c.period_end >= ${since.toISOString()}::timestamptz
      and not exists (select 1 from knowledge_extractions k where k.event_id = c.event_id)
    order by c.event_id desc`);
  return [...rows].map((r) => Number(r.event_id));
}

/** The event's longest documents, at most EXTRACT_MAX_DOCS. */
async function loadDocs(db: Database, eventId: number): Promise<EventDoc[]> {
  const rows = await db.execute<{
    id: string;
    title: string;
    source_name: string;
    default_role: string;
    text: string;
  }>(sql`
    select d.id, coalesce(d.title, e.title) as title, s.name as source_name, s.default_role, dt.text
    from event_documents ed
    join events e on e.id = ed.event_id
    join documents d on d.id = ed.document_id
    join sources s on s.id = d.source_id
    join doc_text dt on dt.document_id = d.id
    where ed.event_id = ${eventId}
    order by char_length(dt.text) desc, d.id
    limit ${EXTRACT_MAX_DOCS}`);
  return [...rows].map((r) => ({
    documentId: Number(r.id),
    title: r.title,
    sourceName: r.source_name,
    role: roleOfSource(r.default_role),
    text: r.text,
  }));
}

/** A Person is created only when a community or press document names them (never from paper author lists). */
function canCreate(m: ExtractedMention, docs: readonly EventDoc[]): boolean {
  if (m.type !== "person") return true;
  const name = normalizeName(m.name);
  return docs.some(
    (d) =>
      (d.role === "community" || d.role === "press") &&
      normalizeName(`${d.title} ${d.text}`).includes(name),
  );
}

/** Resolves and writes one event's mentions; null when another run got there first. */
/** Remembers vectors by text, so the lock-holding writes do not wait on the embedding API. */
export function cachingEmbedder(inner: EmbeddingProvider): EmbeddingProvider {
  const seen = new Map<string, number[]>();
  return {
    provider: inner.provider,
    model: inner.model,
    dimensions: inner.dimensions,
    async embed(texts, task) {
      const missing = [...new Set(texts)].filter((t) => !seen.has(t));
      if (missing.length) {
        const vectors = await inner.embed(missing, task);
        for (const [i, t] of missing.entries()) seen.set(t, vectors[i] as number[]);
      }
      return texts.map((t) => seen.get(t) as number[]);
    },
  };
}

async function store(
  db: Database,
  deps: ResolveDeps,
  eventId: number,
  model: string,
  docs: readonly EventDoc[],
  extracted: readonly ExtractedMention[],
): Promise<{ mentions: number; created: number } | null> {
  return db.transaction(async (tx) => {
    await lockRegistry(tx);
    const done = await tx
      .select()
      .from(knowledgeExtractions)
      .where(eq(knowledgeExtractions.eventId, eventId));
    if (done.length) return null;
    const written = new Set<string>();
    const roots = new Set<number>();
    let created = 0;
    for (const m of extracted) {
      const doc = docs[m.doc - 1];
      if (!doc) continue;
      const r = await resolveMention(tx, deps, {
        name: m.name,
        type: m.type,
        org: m.org ?? null,
        context: `${doc.title}. ${m.span}`,
        canCreate: canCreate(m, docs),
      });
      if (!r) continue;
      if (r.created) created++;
      const key = `${doc.documentId}:${r.entityId}`;
      if (written.has(key)) continue;
      written.add(key);
      roots.add(r.rootId);
      const role = m.role ?? doc.role;
      await writeMention(tx, {
        documentId: doc.documentId,
        entityId: r.entityId,
        eventId,
        role,
        stance: stanceFor(role, m.stance ?? null),
        span: m.span.slice(0, 300),
        confidence: Math.min(m.confidence, r.confidence),
      });
    }
    for (const root of roots) await refreshStatus(tx, root);
    await tx.insert(knowledgeExtractions).values({ eventId, model, nMentions: written.size });
    return { mentions: written.size, created };
  });
}

async function estimateCost(db: Database, ids: readonly number[]): Promise<number> {
  let chars = 0;
  for (const id of ids) {
    chars += EXTRACT_SYSTEM.length + extractPrompt(await loadDocs(db, id)).length;
  }
  return (chars / 4) * (PRICE.input / 1e6) + ids.length * PRICE.outputTokens * (PRICE.output / 1e6);
}

/** Calls the model for one event; null on an API error or an unreadable reply. */
async function extract(llm: LlmProvider, eventId: number, docs: readonly EventDoc[]) {
  try {
    const reply = await llm.generateText({
      task: "entity_extract",
      system: EXTRACT_SYSTEM,
      prompt: extractPrompt(docs),
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      temperature: 0,
      thinking: false,
    });
    const parsed = parseExtraction(reply);
    if (!parsed)
      log.warn("không đọc được JSON trích xuất", { eventId, reply: reply.slice(0, 200) });
    else if (parsed.dropped)
      log.warn("bỏ mention sai khuôn hoặc loại lạ", { eventId, dropped: parsed.dropped });
    return parsed;
  } catch (err) {
    log.warn("gọi model trích xuất lỗi", {
      eventId,
      error: (err instanceof Error ? err.message : String(err)).slice(0, 300),
    });
    return null;
  }
}

export async function runExtraction(
  deps: ExtractionDeps,
  opts: { days: number; limit?: number; apply: boolean },
): Promise<ExtractionReport> {
  const pending = await pendingEventIds(deps.db, opts.days);
  const ids = pending.slice(0, Math.min(opts.limit ?? EXTRACT_MAX_CALLS, EXTRACT_MAX_CALLS));
  const report: ExtractionReport = {
    pending: pending.length,
    calls: ids.length,
    estimatedCostUsd: null,
    skipped: null,
    extracted: 0,
    failed: 0,
    mentions: 0,
    created: 0,
    resolveCalls: 0,
  };
  if (!opts.apply) return { ...report, estimatedCostUsd: await estimateCost(deps.db, ids) };
  const { llm } = deps;
  if (!llm) {
    log.warn("chưa có AI_GATEWAY_API_KEY, bỏ qua trích xuất thực thể");
    return { ...report, skipped: "no_key" };
  }
  const budget = { resolveCalls: RESOLVE_MAX_CALLS };
  const embeds = deps.embedder ? cachingEmbedder(deps.embedder) : deps.embedder;
  const resolve: ResolveDeps = {
    llm,
    embedder: embeds,
    budget,
    ...(deps.random ? { random: deps.random } : {}),
  };
  // Calls run in parallel per batch; writes are sequential so one new name cannot become two entities.
  for (let i = 0; i < ids.length; i += CONCURRENCY) {
    const batch = await Promise.all(
      ids.slice(i, i + CONCURRENCY).map(async (eventId) => {
        const docs = await loadDocs(deps.db, eventId);
        return docs.length ? { eventId, docs, parsed: await extract(llm, eventId, docs) } : null;
      }),
    );
    // One embedding call for the whole batch, outside the registry lock.
    const texts = batch.flatMap(
      (item) =>
        item?.parsed?.mentions.map((m) => mentionEmbedText(m.name, m.type, m.org ?? null)) ?? [],
    );
    if (texts.length) await embeds?.embed([...new Set(texts)], "entity_embed");
    for (const item of batch) {
      if (!item) continue;
      if (!item.parsed) {
        report.failed++;
        continue;
      }
      try {
        const r = await store(
          deps.db,
          resolve,
          item.eventId,
          llm.model,
          item.docs,
          item.parsed.mentions,
        );
        if (!r) continue;
        report.extracted++;
        report.mentions += r.mentions;
        report.created += r.created;
      } catch (err) {
        report.failed++;
        log.warn("không ghi được mention của sự kiện", {
          eventId: item.eventId,
          error: (err instanceof Error ? err.message : String(err)).slice(0, 300),
        });
      }
    }
  }
  report.resolveCalls = RESOLVE_MAX_CALLS - budget.resolveCalls;
  log.info("trích xuất thực thể xong", { ...report });
  return report;
}
