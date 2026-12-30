/**
 * Job queue on Postgres itself (pg-boss). Queues are declared in one place so the scheduler and
 * worker always see the same configuration.
 */
import { PgBoss } from "pg-boss";

export const QUEUE = {
  fetch: "fetch",
  fetchDead: "fetch_dead",
  process: "process",
  baselines: "baselines",
  digest: "digest",
  feed: "feed_build",
  pages: "pages",
  repoStats: "repo_stats",
  chatPurge: "chat_purge",
  knowledge: "knowledge_extract",
  statsRefresh: "stats_refresh",
} as const;

/** Dashboard materialized views are refreshed every 15 minutes (screen 6). */
export const STATS_REFRESH_CRON = "*/15 * * * *";
/** The process job runs periodically and finds pending work by itself, so one fixed schedule is enough. */
export const PROCESS_CRON = "*/5 * * * *";
/** Fetches the linked pages, on the same rhythm as process (process waits for pages up to 30 minutes). */
export const PAGES_CRON = "*/5 * * * *";

/**
 * Snapshot the GitHub repo star counts at 06:20 Vietnam time (23:20 UTC): after the two repo sources (06:00 Search,
 * 06:10 Trending), so new repos get a first measurement today, before the 07:00 digest.
 */
export const REPO_STATS_CRON = "20 6 * * *";

/** Baselines are recomputed daily at 06:30 Vietnam time, before the 07:00 digest. */
export const BASELINES_CRON = "30 6 * * *";
/** Vietnam time for the hourly schedules (baselines, digest). */
export const VN_TZ = "Asia/Ho_Chi_Minh";

/** Chat retention purge at 03:40 Vietnam time, away from the morning jobs. */
export const CHAT_PURGE_CRON = "40 3 * * *";

/**
 * Feed snapshots at 07:00 Vietnam time, for every profile with a topic (no channel needed). When it ends, the worker
 * queues the digest, so notifications only announce a feed that already exists.
 */
export const FEED_CRON = "0 7 * * *";

/**
 * Safety net for the digest: the normal path is the worker queueing it right after the feed job (07:00). This run at 07:30
 * only matters if that hand-over was lost; the digest is idempotent, so a recipient already sent to is not sent again.
 * The slot is still the 07:00 one (`DIGEST_HOUR_VN` in jobs/digest.ts).
 */
export const DIGEST_CRON = "30 7 * * *";

/** `profileId` absent = every eligible profile (the daily run); present = one profile (first visit to the web feed). */
export interface FeedJob {
  profileId?: number;
  /** ISO time of the slot; absent = the latest 07:00 slot. */
  slot?: string;
}

/** Re-sending the same on-demand build is ignored for this long, so a failing build is not retried on every page load. */
export const FEED_BUILD_THROTTLE_SECONDS = 900;

/**
 * Queues the build of one profile's feed snapshot for `slot` (first visit with no snapshot yet). Returns `null` when the
 * same build was queued recently (waiting, running, or inside the throttle window).
 */
export async function enqueueFeedBuild(
  boss: Pick<PgBoss, "send">,
  profileId: number,
  slot: Date,
): Promise<string | null> {
  return boss.send(QUEUE.feed, { profileId, slot: slot.toISOString() } satisfies FeedJob, {
    singletonKey: `p${profileId}:${slot.toISOString()}`,
    singletonSeconds: FEED_BUILD_THROTTLE_SECONDS,
  });
}

export interface FetchJob {
  sourceId: number;
  /** Number of times the job was rescheduled because of rate limiting (HTTP 429); empty = regular scheduled run. */
  rateLimited?: number;
}

/**
 * Queues one fetch of a source now. Returns `null` if that source already has a job waiting, retrying
 * or running: the `stately` policy alone would still let one more job wait behind a running one.
 */
export async function enqueueFetch(
  boss: Pick<PgBoss, "findJobs" | "send">,
  sourceId: number,
): Promise<string | null> {
  const key = String(sourceId);
  const jobs = await boss.findJobs(QUEUE.fetch, { key });
  if (jobs.some((j) => ["created", "retry", "active"].includes(j.state))) return null;
  return boss.send(QUEUE.fetch, { sourceId } satisfies FetchJob, { singletonKey: key });
}

export function createBoss(databaseUrl: string, opts: { schedule: boolean }): PgBoss {
  return new PgBoss({ connectionString: databaseUrl, schedule: opts.schedule, max: 4 });
}

export async function ensureQueues(boss: PgBoss): Promise<void> {
  await boss.createQueue(QUEUE.fetchDead, { retentionSeconds: 30 * 24 * 3600 });
  await boss.createQueue(QUEUE.fetch, {
    // `stately`: each source (singletonKey) has at most one pending job and one running job.
    // A slow source does not stack more jobs when the next cron run arrives.
    policy: "stately",
    retryLimit: 3,
    retryDelay: 30,
    retryBackoff: true,
    expireInSeconds: 600,
    deadLetter: QUEUE.fetchDead,
  });
  await boss.createQueue(QUEUE.process, {
    // One process run at a time: two parallel runs would merge the same document twice.
    policy: "stately",
    retryLimit: 2,
    retryDelay: 60,
    retryBackoff: true,
    expireInSeconds: 1800,
  });
  await boss.createQueue(QUEUE.pages, {
    policy: "stately",
    retryLimit: 1,
    retryDelay: 60,
    expireInSeconds: 1200,
  });
  await boss.createQueue(QUEUE.feed, {
    // One feed run at a time (the LLM summaries of two parallel runs would be paid twice). A retry rebuilds only the
    // profiles that have no `ready` snapshot yet.
    policy: "stately",
    retryLimit: 3,
    retryDelay: 120,
    retryBackoff: true,
    expireInSeconds: 1800,
  });
  await boss.createQueue(QUEUE.digest, {
    // One digest run at a time: two parallel runs would send the same position.
    // A retry sends only the missing part (saved plan), not duplicates.
    policy: "stately",
    retryLimit: 4,
    retryDelay: 120,
    retryBackoff: true,
    expireInSeconds: 900,
  });
  await boss.createQueue(QUEUE.repoStats, {
    // Safe retry: if the repo was snapshotted in the last 12 hours, the next run skips it and does not write a duplicate.
    policy: "stately",
    retryLimit: 2,
    retryDelay: 300,
    retryBackoff: true,
    expireInSeconds: 900,
  });
  await boss.createQueue(QUEUE.chatPurge, {
    // Idempotent delete: a retry or a second run removes nothing extra.
    policy: "stately",
    retryLimit: 2,
    retryDelay: 300,
    expireInSeconds: 600,
  });
  await boss.createQueue(QUEUE.knowledge, {
    // One extraction at a time; extracted events are skipped, so a retry pays only for what is missing.
    policy: "stately",
    retryLimit: 1,
    retryDelay: 300,
    expireInSeconds: 1800,
  });
  await boss.createQueue(QUEUE.statsRefresh, {
    // `stately`: refreshes never stack; rerunning one is harmless.
    policy: "stately",
    retryLimit: 1,
    retryDelay: 60,
    expireInSeconds: 600,
  });
  await boss.createQueue(QUEUE.baselines, {
    policy: "stately",
    retryLimit: 2,
    retryDelay: 120,
    expireInSeconds: 900,
  });
}
