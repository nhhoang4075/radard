/**
 * Storage of chatbot conversations. The only writer of `chat_threads` and `chat_messages`. Every function takes the
 * session's `profileId` and filters by it: another profile's thread behaves like a thread that does not exist.
 *
 * `chat_messages.cost_usd` is the source of the daily budget (`llm_calls` has no profile column).
 */
import { vnDayBounds } from "@radard/core";
import { chatMessages, chatThreads, type Database } from "@radard/db";
import { and, asc, desc, eq, isNull, lt, sql } from "drizzle-orm";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TITLE_MAX = 80;
const THREADS_MAX = 100;
/** Conversations are kept this long after their last message (spec: "Giữ 90 ngày"). */
export const CHAT_RETENTION_DAYS = 90;

export interface StoredMessage {
  id: string;
  role: "user" | "assistant";
  parts: unknown[];
}

export async function findThread(
  db: Database,
  profileId: number,
  id: string,
): Promise<{ id: string; title: string } | null> {
  if (!UUID_RE.test(id)) return null;
  const [t] = await db
    .select({ id: chatThreads.id, title: chatThreads.title })
    .from(chatThreads)
    .where(
      and(
        eq(chatThreads.id, id),
        eq(chatThreads.profileId, profileId),
        isNull(chatThreads.deletedAt),
      ),
    );
  return t ?? null;
}

export async function createThread(
  db: Database,
  o: { profileId: number; firstText: string; now: Date },
): Promise<{ id: string; title: string }> {
  const title = o.firstText.replace(/\s+/g, " ").trim().slice(0, TITLE_MAX);
  const [t] = await db
    .insert(chatThreads)
    .values({ profileId: o.profileId, title, createdAt: o.now, updatedAt: o.now })
    .returning({ id: chatThreads.id, title: chatThreads.title });
  if (!t) throw new Error("không tạo được hội thoại");
  return t;
}

export async function listThreads(db: Database, profileId: number) {
  return db
    .select({ id: chatThreads.id, title: chatThreads.title, updatedAt: chatThreads.updatedAt })
    .from(chatThreads)
    .where(and(eq(chatThreads.profileId, profileId), isNull(chatThreads.deletedAt)))
    .orderBy(desc(chatThreads.updatedAt))
    .limit(THREADS_MAX);
}

/** Messages of a thread in order; rows with no parts (an answer that never produced anything) are left out. */
export async function threadMessages(
  db: Database,
  profileId: number,
  threadId: string,
): Promise<StoredMessage[]> {
  const rows = await db
    .select({ id: chatMessages.id, role: chatMessages.role, parts: chatMessages.parts })
    .from(chatMessages)
    .where(and(eq(chatMessages.threadId, threadId), eq(chatMessages.profileId, profileId)))
    .orderBy(asc(chatMessages.seq));
  return rows.filter((r) => r.parts.length > 0) as StoredMessage[];
}

export async function addMessage(
  db: Database,
  m: StoredMessage & { threadId: string; profileId: number; now: Date },
): Promise<void> {
  await db.insert(chatMessages).values({
    id: m.id,
    threadId: m.threadId,
    profileId: m.profileId,
    role: m.role,
    parts: m.parts,
    createdAt: m.now,
  });
  await db
    .update(chatThreads)
    .set({ updatedAt: m.now })
    .where(and(eq(chatThreads.id, m.threadId), eq(chatThreads.profileId, m.profileId)));
}

/** Adds the usage of one model call to the answer row, as soon as the call ends, so the budget sees it. */
export async function addUsage(
  db: Database,
  o: {
    messageId: string;
    profileId: number;
    inputTokens: number;
    outputTokens: number;
    costUsd: number;
  },
): Promise<void> {
  await db
    .update(chatMessages)
    .set({
      inputTokens: sql`coalesce(${chatMessages.inputTokens}, 0) + ${o.inputTokens}::int`,
      outputTokens: sql`coalesce(${chatMessages.outputTokens}, 0) + ${o.outputTokens}::int`,
      costUsd: sql`${chatMessages.costUsd} + ${o.costUsd}::float8`,
    })
    .where(and(eq(chatMessages.id, o.messageId), eq(chatMessages.profileId, o.profileId)));
}

/** Stores the finished answer. A thread deleted while the answer was streaming stays empty. */
export async function setAnswerParts(
  db: Database,
  o: { messageId: string; profileId: number; parts: unknown[] },
): Promise<void> {
  await db
    .update(chatMessages)
    .set({ parts: o.parts })
    .where(
      and(
        eq(chatMessages.id, o.messageId),
        eq(chatMessages.profileId, o.profileId),
        sql`exists (select 1 from chat_threads t where t.id = ${chatMessages.threadId} and t.deleted_at is null)`,
      ),
    );
}

/** Hides the thread and wipes its content; cost rows stay. False when it is not this profile's thread. */
export async function deleteThread(
  db: Database,
  o: { profileId: number; id: string; now: Date },
): Promise<boolean> {
  if (!UUID_RE.test(o.id)) return false;
  return db.transaction(async (tx) => {
    const gone = await tx
      .update(chatThreads)
      .set({ deletedAt: o.now, title: "" })
      .where(
        and(
          eq(chatThreads.id, o.id),
          eq(chatThreads.profileId, o.profileId),
          isNull(chatThreads.deletedAt),
        ),
      )
      .returning({ id: chatThreads.id });
    if (gone.length === 0) return false;
    await tx
      .update(chatMessages)
      .set({ parts: [] })
      .where(and(eq(chatMessages.threadId, o.id), eq(chatMessages.profileId, o.profileId)));
    return true;
  });
}

export interface DailyUsage {
  spentUsd: number;
  limitUsd: number;
  resetsAt: string;
}

/** Cost of the profile's chat answers in the Vietnam-time day containing `now`. */
export async function dailyUsage(
  db: Database,
  o: { profileId: number; limitUsd: number; now: Date },
): Promise<DailyUsage> {
  const { start, end } = vnDayBounds(o.now);
  const [row] = await db.execute<{ spent: number }>(sql`
    select coalesce(sum(cost_usd), 0)::float8 as spent from chat_messages
    where profile_id = ${o.profileId}
      and created_at >= ${start.toISOString()}::timestamptz and created_at < ${end.toISOString()}::timestamptz`);
  return {
    spentUsd: Number(row?.spent ?? 0),
    limitUsd: o.limitUsd,
    resetsAt: end.toISOString(),
  };
}

/**
 * Daily retention purge, all profiles: removes threads (soft-deleted ones too) not updated for CHAT_RETENTION_DAYS;
 * their messages go with them (cascade). Returns the number of threads removed.
 */
export async function purgeOldThreads(db: Database, now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - CHAT_RETENTION_DAYS * 86_400_000);
  const gone = await db
    .delete(chatThreads)
    .where(lt(chatThreads.updatedAt, cutoff))
    .returning({ id: chatThreads.id });
  return gone.length;
}
