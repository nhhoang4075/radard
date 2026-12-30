/**
 * Per-profile daily quotas (table `profile_quota`). `takeQuota` is the only writer: one atomic statement that adds 1 to
 * the counter only while it is below the limit, so concurrent requests can never pass the limit together.
 */
import { sql } from "drizzle-orm";
import type { Database } from "./client.ts";
import { vnDate } from "./feed.ts";

export interface QuotaResult {
  /** `true` = this use was counted and may proceed. */
  allowed: boolean;
  /** Uses counted today after this call (equals `limit` when refused). */
  used: number;
  limit: number;
}

/**
 * Counts one use of `kind` for the profile on the Vietnam day of `now`. Refused (nothing written) once `limit` uses are counted.
 * A use whose work later fails still counts: the limit is about spend, so it errs on the safe side.
 */
export async function takeQuota(
  db: Database,
  o: { profileId: number; kind: string; limit: number; now?: Date },
): Promise<QuotaResult> {
  const day = vnDate(o.now ?? new Date());
  if (o.limit <= 0) return { allowed: false, used: 0, limit: o.limit };
  const rows = await db.execute<{ count: number }>(sql`
    insert into profile_quota (profile_id, day, kind, count)
    values (${o.profileId}, ${day}, ${o.kind}, 1)
    on conflict (profile_id, day, kind)
    do update set count = profile_quota.count + 1
      where profile_quota.count < ${o.limit}
    returning count`);
  const row = rows[0];
  return row
    ? { allowed: true, used: Number(row.count), limit: o.limit }
    : { allowed: false, used: o.limit, limit: o.limit };
}

/**
 * Tasks done per profile on a schedule (the 07:00 feed build: taste score, labels). They carry a `profile_id` too, but
 * one profile's scheduled spend must never block the others' chat, so the ceiling below leaves them out. This is a
 * deny-list on purpose: a new task counts toward the ceiling by default, so a paid user action can't slip past it.
 */
export const SCHEDULED_PROFILE_TASKS = ["taste_score", "digest_labels"] as const;

/**
 * Model spend today (Vietnam day) that users trigger: every `llm_calls` row with a profile except the scheduled
 * tasks above, all profiles together. Shared work (summaries, document processing) is not counted.
 */
export async function userSpendToday(db: Database, now: Date = new Date()): Promise<number> {
  const dayStart = new Date(`${vnDate(now)}T00:00:00+07:00`);
  const rows = await db.execute<{ total: number | null }>(sql`
    select coalesce(sum(cost_usd), 0)::float as total
    from llm_calls
    where profile_id is not null
      and task not in (${sql.join(
        SCHEDULED_PROFILE_TASKS.map((t) => sql`${t}`),
        sql`, `,
      )})
      and at >= ${dayStart}`);
  return Number(rows[0]?.total ?? 0);
}

/** `true` once today's user-triggered spend has reached `limitUsd` (the ceiling for ALL profiles together). */
export async function userBudgetExhausted(
  db: Database,
  limitUsd: number,
  now: Date = new Date(),
): Promise<boolean> {
  return (await userSpendToday(db, now)) >= limitUsd;
}
