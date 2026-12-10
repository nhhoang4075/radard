/**
 * LLM taste score L (owner decision 10/12/2026): asks a model how much the profile owner would like an event, from the
 * profile's own taste text. The judge's AUC (~0.76-0.82) was validated only on ~60 labelled items (small sample).
 *
 * Scores are cached per (profile, event, prompt_version) in `event_llm_scores`; only missing events cost a call.
 * Everything here is keyed by profile_id: one profile's taste text and scores are never used for another.
 * A failure (API error, unparsable reply) leaves that event without a score; the caller then uses L = null.
 */
import {
  createLogger,
  type LlmProvider,
  parseTasteReply,
  tasteL,
  tastePromptVersion,
  tasteSystemPrompt,
  tasteUserPrompt,
} from "@radard/core";
import {
  candidatePool,
  type Database,
  eventLlmScores,
  feedItems,
  feedSnapshots,
  profile,
} from "@radard/db";
import { and, eq, gte, inArray, sql } from "drizzle-orm";

const log = createLogger("taste-score");

/** Parallel model calls. */
export const TASTE_CONCURRENCY = 8;
/** Hard cap of model calls in one run; the rest of the events keep L = null. */
export const TASTE_MAX_CALLS = 400;
const MAX_OUTPUT_TOKENS = 800;

export interface TasteInputRow {
  eventId: number;
  title: string;
  sourceName: string;
  docText: string;
}

/** The profile's taste text and its prompt version; null when the profile has no taste text. */
export async function loadTaste(
  db: Database,
  profileId: number,
): Promise<{ text: string; version: string } | null> {
  const [row] = await db
    .select({ text: profile.tasteText })
    .from(profile)
    .where(eq(profile.id, profileId));
  const text = row?.text?.trim();
  return text ? { text, version: tastePromptVersion(text) } : null;
}

/** Cached scores (event id → integer 1..5) of this profile and prompt version. */
export async function cachedScores(
  db: Database,
  profileId: number,
  version: string,
  eventIds: readonly number[],
): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  const ids = [...new Set(eventIds)];
  for (let i = 0; i < ids.length; i += 1000) {
    const rows = await db
      .select({ eventId: eventLlmScores.eventId, score: eventLlmScores.score })
      .from(eventLlmScores)
      .where(
        and(
          eq(eventLlmScores.profileId, profileId),
          eq(eventLlmScores.promptVersion, version),
          inArray(eventLlmScores.eventId, ids.slice(i, i + 1000)),
        ),
      );
    for (const r of rows) out.set(r.eventId, r.score);
  }
  return out;
}

/**
 * What the judge sees for each event: the title, and the source and text of the event's best document (longest
 * doc_text; tie: highest similarity). Events with no document text are absent.
 */
export async function loadTasteInputs(
  db: Database,
  eventIds: readonly number[],
): Promise<TasteInputRow[]> {
  const out: TasteInputRow[] = [];
  for (let i = 0; i < eventIds.length; i += 500) {
    const chunk = eventIds.slice(i, i + 500);
    const rows = await db.execute<{
      event_id: string;
      title: string;
      source_name: string;
      doc_text: string;
    }>(sql`
      select distinct on (ed.event_id)
        ed.event_id, e.title, s.name as source_name, dt.text as doc_text
      from event_documents ed
      join events e on e.id = ed.event_id
      join documents d on d.id = ed.document_id
      join sources s on s.id = d.source_id
      join doc_text dt on dt.document_id = d.id
      where ed.event_id = any(${`{${chunk.join(",")}}`}::bigint[])
      order by ed.event_id, char_length(dt.text) desc, ed.similarity desc`);
    for (const r of rows) {
      out.push({
        eventId: Number(r.event_id),
        title: r.title,
        sourceName: r.source_name,
        docText: r.doc_text,
      });
    }
  }
  return out;
}

/** Calls the model for one event, retrying once on a transient error (not on a bad reply). */
async function askOnce(
  llm: LlmProvider,
  system: string,
  row: TasteInputRow,
  usage: { inputTokens: number; outputTokens: number; costUsd: number | null }[],
): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await llm.generateText({
        task: "taste_score",
        system,
        prompt: tasteUserPrompt(row),
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        temperature: 0,
        thinking: false,
        onUsage: (u) => usage.push(u),
      });
    } catch (err) {
      // `isRetryable === false` is how the AI SDK marks errors that retrying cannot fix (4xx).
      const retryable = (err as { isRetryable?: boolean }).isRetryable !== false;
      if (attempt >= 1 || !retryable) throw err;
    }
  }
}

type NewRow = typeof eventLlmScores.$inferInsert;

async function scoreOne(
  llm: LlmProvider,
  system: string,
  profileId: number,
  version: string,
  row: TasteInputRow,
): Promise<NewRow | null> {
  const usage: { inputTokens: number; outputTokens: number; costUsd: number | null }[] = [];
  try {
    const text = await askOnce(llm, system, row, usage);
    const v = parseTasteReply(text);
    if (!v) {
      log.warn("không đọc được câu trả lời chấm gu, bỏ qua sự kiện", {
        profileId,
        eventId: row.eventId,
        reply: text.slice(0, 200),
      });
      return null;
    }
    const u = usage.at(-1);
    return {
      profileId,
      eventId: row.eventId,
      promptVersion: version,
      model: llm.model,
      score: v.score,
      verdict: v.verdict,
      empty: v.empty,
      confidence: v.confidence,
      reason: v.reason,
      inputTokens: u?.inputTokens ?? null,
      outputTokens: u?.outputTokens ?? null,
      costUsd: u?.costUsd ?? null,
    };
  } catch (err) {
    log.warn("gọi model chấm gu lỗi, bỏ qua sự kiện", {
      profileId,
      eventId: row.eventId,
      error: (err instanceof Error ? err.message : String(err)).slice(0, 300),
    });
    return null;
  }
}

/** Runs `fn` over `items` with at most `limit` in flight. */
async function pool<T, R>(
  items: readonly T[],
  limit: number,
  fn: (x: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < items.length; i = next++) out[i] = await fn(items[i] as T);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** Events of `eventIds` with no cached score for this profile's current taste text, and the text's version. */
export async function pendingEvents(
  db: Database,
  profileId: number,
  eventIds: readonly number[],
): Promise<{
  version: string;
  text: string;
  cached: Map<number, number>;
  missing: number[];
} | null> {
  const taste = await loadTaste(db, profileId);
  if (!taste) return null;
  const cached = await cachedScores(db, profileId, taste.version, eventIds);
  const missing = [...new Set(eventIds)].filter((id) => !cached.has(id));
  return { ...taste, cached, missing };
}

/**
 * Scores `eventIds` for the profile: cached rows first, the model only for the rest (at most TASTE_MAX_CALLS per run),
 * new rows inserted (ON CONFLICT DO NOTHING). Returns event id → integer score 1..5; events that failed or have no
 * text are absent. A profile without taste text returns an empty map and makes no calls. `llm` null: cache only.
 */
export async function scoreEvents(
  db: Database,
  llm: LlmProvider | null,
  profileId: number,
  eventIds: readonly number[],
): Promise<Map<number, number>> {
  const pending = await pendingEvents(db, profileId, eventIds);
  if (!pending) return new Map();
  const scores = new Map(pending.cached);
  if (!llm || pending.missing.length === 0) return scores;
  let todo = pending.missing;
  if (todo.length > TASTE_MAX_CALLS) {
    log.warn("quá nhiều sự kiện chưa chấm gu, chỉ chấm phần đầu", {
      profileId,
      missing: todo.length,
      cap: TASTE_MAX_CALLS,
    });
    todo = todo.slice(0, TASTE_MAX_CALLS);
  }
  const inputs = await loadTasteInputs(db, todo);
  const system = tasteSystemPrompt(pending.text);
  const results = await pool(inputs, TASTE_CONCURRENCY, (row) =>
    scoreOne(llm, system, profileId, pending.version, row),
  );
  const fresh = results.filter((r): r is NewRow => r !== null);
  for (let i = 0; i < fresh.length; i += 200) {
    await db
      .insert(eventLlmScores)
      .values(fresh.slice(i, i + 200))
      .onConflictDoNothing();
  }
  for (const r of fresh) scores.set(r.eventId, r.score);
  log.info("đã chấm gu", {
    profileId,
    version: pending.version,
    cached: pending.cached.size,
    asked: inputs.length,
    scored: fresh.length,
  });
  return scores;
}

/** Stores the profile's taste text (trimmed); returns its prompt version. Throws on empty text or an unknown profile. */
export async function setTasteText(db: Database, profileId: number, text: string): Promise<string> {
  const trimmed = text.trim();
  if (!trimmed) throw new Error("file taste rỗng, không lưu");
  const rows = await db
    .update(profile)
    .set({ tasteText: trimmed, updatedAt: sql`now()` })
    .where(eq(profile.id, profileId))
    .returning({ id: profile.id });
  if (rows.length === 0) throw new Error(`không có hồ sơ ${profileId}`);
  return tastePromptVersion(trimmed);
}

export interface TasteBackfill {
  version: string | null;
  events: number;
  cached: number;
  uncached: number;
  /** Model calls this run would make (capped). */
  calls: number;
  scored: number;
  updatedPool: number;
  updatedFeed: number;
}

/**
 * `taste score`: every candidate_pool event of the last `days` days. Without `apply` it only counts (no model calls, no
 * writes). With `apply` it scores the events, stores `event_llm_scores` and fills `candidate_pool.l` and `feed_items.l`
 * of those rows (L as used in S; S itself is not recomputed).
 */
export async function backfillTaste(
  db: Database,
  llm: LlmProvider | null,
  profileId: number,
  days: number,
  apply: boolean,
): Promise<TasteBackfill> {
  const since = new Date(Date.now() - days * 86_400_000);
  const ids = (
    await db.execute<{ event_id: string }>(sql`
      select distinct event_id from candidate_pool
      where profile_id = ${profileId} and period_end >= ${since.toISOString()}::timestamptz`)
  ).map((r) => Number(r.event_id));
  const pending = await pendingEvents(db, profileId, ids);
  const out: TasteBackfill = {
    version: pending?.version ?? null,
    events: ids.length,
    cached: pending?.cached.size ?? 0,
    uncached: pending?.missing.length ?? 0,
    calls: Math.min(pending?.missing.length ?? 0, TASTE_MAX_CALLS),
    scored: 0,
    updatedPool: 0,
    updatedFeed: 0,
  };
  if (!apply || !pending) return out;
  if (!llm) throw new Error("chưa có AI_GATEWAY_API_KEY, không gọi được model");
  const scores = await scoreEvents(db, llm, profileId, ids);
  out.scored = scores.size - out.cached;
  for (const [eventId, score] of scores) {
    const l = tasteL(score);
    const pool = await db
      .update(candidatePool)
      .set({ l })
      .where(
        and(
          eq(candidatePool.profileId, profileId),
          eq(candidatePool.eventId, eventId),
          gte(candidatePool.periodEnd, since),
        ),
      )
      .returning({ id: candidatePool.id });
    const feed = await db
      .update(feedItems)
      .set({ l })
      .where(
        and(
          eq(feedItems.profileId, profileId),
          eq(feedItems.eventId, eventId),
          inArray(
            feedItems.snapshotId,
            db
              .select({ id: feedSnapshots.id })
              .from(feedSnapshots)
              .where(
                and(eq(feedSnapshots.profileId, profileId), gte(feedSnapshots.periodEnd, since)),
              ),
          ),
        ),
      )
      .returning({ id: feedItems.id });
    out.updatedPool += pool.length;
    out.updatedFeed += feed.length;
  }
  return out;
}
