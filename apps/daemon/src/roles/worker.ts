/**
 * Worker role: receives `fetch` (collect) and `process` (process) jobs from pg-boss.
 */
import { createLogger } from "@radard/core";
import type { PgBoss } from "pg-boss";
import { purgeOldThreads } from "../agent/threads.ts";
import { type FeedJob, type FetchJob, QUEUE } from "../boss.ts";
import { env } from "../env.ts";
import { runBaselines } from "../jobs/baselines.ts";
import { type DigestJobDeps, digestSlot, runDigestAll } from "../jobs/digest.ts";
import { type FeedAllDeps, runFeedAll } from "../jobs/feed.ts";
import { type FetchDeps, rateLimitDelaySeconds, runFetch } from "../jobs/fetch.ts";
import { type ExtractionDeps, runExtraction } from "../jobs/knowledge-extract.ts";
import { fetchPages, type PagesDeps } from "../jobs/pages.ts";
import { type ProcessDeps, runProcess } from "../jobs/process.ts";
import { runRepoStats } from "../jobs/repo-stats.ts";
import { refreshStats } from "../jobs/stats.ts";

const log = createLogger("worker");

export async function startWorker(
  boss: PgBoss,
  deps: FetchDeps,
  opts: {
    concurrency: number;
    process: ProcessDeps | null;
    digest: DigestJobDeps | null;
    feed: FeedAllDeps;
    pages: PagesDeps;
    /** Null unless KNOWLEDGE_EXTRACT=1. */
    knowledge: ExtractionDeps | null;
  },
): Promise<void> {
  await boss.work<FetchJob>(QUEUE.fetch, { localConcurrency: opts.concurrency }, async (jobs) => {
    for (const job of jobs) {
      let outcome: Awaited<ReturnType<typeof runFetch>>;
      try {
        outcome = await runFetch(job.data.sourceId, deps);
      } catch (err) {
        const attempt = job.data.rateLimited ?? 0;
        const wait = rateLimitDelaySeconds(err, attempt);
        if (wait === null) throw err;
        await boss.send(
          QUEUE.fetch,
          { sourceId: job.data.sourceId, rateLimited: attempt + 1 } satisfies FetchJob,
          { startAfter: wait, singletonKey: String(job.data.sourceId) },
        );
        log.warn("nguồn giới hạn tốc độ (429), hẹn lại", {
          sourceId: job.data.sourceId,
          sauGiay: wait,
          lanHen: attempt + 1,
        });
        continue;
      }
      if (outcome.behind) {
        log.warn("fetch chưa bắt kịp, lượt sau đọc tiếp", {
          sourceId: job.data.sourceId,
          ...outcome,
        });
      } else {
        log.info("fetch xong", { sourceId: job.data.sourceId, ...outcome });
      }
    }
  });
  log.info("đang nhận job", { queue: QUEUE.fetch, concurrency: opts.concurrency });

  await boss.work(QUEUE.baselines, { localConcurrency: 1 }, async () => {
    await runBaselines(deps.db);
  });
  log.info("đang nhận job", { queue: QUEUE.baselines });

  await boss.work(QUEUE.repoStats, { localConcurrency: 1 }, async () => {
    await runRepoStats({ db: deps.db, http: deps.http });
  });
  log.info("đang nhận job", { queue: QUEUE.repoStats, token: Boolean(process.env.GITHUB_TOKEN) });

  await boss.work(QUEUE.chatPurge, { localConcurrency: 1 }, async () => {
    const threads = await purgeOldThreads(deps.db, new Date());
    if (threads > 0) log.info("đã xoá hội thoại quá hạn", { threads });
  });
  log.info("đang nhận job", { queue: QUEUE.chatPurge });

  await boss.work(QUEUE.statsRefresh, { localConcurrency: 1 }, async () => {
    await refreshStats(deps.db);
  });
  log.info("đang nhận job", { queue: QUEUE.statsRefresh });

  const pagesDeps = opts.pages;
  await boss.work(QUEUE.pages, { localConcurrency: 1 }, async () => {
    // Two days: items fetched late (cursor moved back, daemon was down for a while) still get their pages downloaded.
    await fetchPages(pagesDeps, { since: new Date(Date.now() - 2 * 86_400_000), limit: 300 });
  });
  log.info("đang nhận job", { queue: QUEUE.pages });

  const knowledge = opts.knowledge;
  if (knowledge) {
    await boss.work(QUEUE.knowledge, { localConcurrency: 1 }, async () => {
      // Two days: events of a digest run that failed or was missed are still extracted.
      await runExtraction(knowledge, { days: 2, apply: true });
    });
    log.info("đang nhận job", { queue: QUEUE.knowledge });
  }

  const digestDeps = opts.digest;
  const feedDeps = opts.feed;
  await boss.work<FeedJob>(QUEUE.feed, { localConcurrency: 1 }, async (jobs) => {
    for (const job of jobs) {
      const slot = job.data.slot ? new Date(job.data.slot) : digestSlot(new Date());
      if (Number.isNaN(slot.getTime())) throw new Error("job feed có slot không hợp lệ");
      if (job.data.profileId !== undefined) {
        // On demand (first visit to the web feed): one profile, no notification.
        await runFeedAll(feedDeps, slot, job.data.profileId);
        continue;
      }
      try {
        await runFeedAll(feedDeps, slot);
      } finally {
        // The digest only announces feeds that exist, so it follows the feed job; also when some profiles failed (it
        // retries those itself). Without a bot token there is no digest job and nothing to queue.
        if (digestDeps) await boss.send(QUEUE.digest, {});
      }
    }
  });
  log.info("đang nhận job", { queue: QUEUE.feed, summaries: Boolean(feedDeps.llm) });

  if (digestDeps) {
    await boss.work(QUEUE.digest, { localConcurrency: 1 }, async () => {
      await runDigestAll(digestDeps);
      // After the ranking has written the candidate pool; a separate job so it can never delay or fail the digest.
      if (knowledge) await boss.send(QUEUE.knowledge, {});
    });
    log.info("đang nhận job", { queue: QUEUE.digest, summaries: Boolean(digestDeps.llm) });
  } else log.warn("job digest tắt: chưa đặt TELEGRAM_BOT_TOKEN");

  const processDeps = opts.process;
  if (!processDeps) {
    log.warn("job process tắt: chưa cấu hình embedder (AI_GATEWAY_API_KEY hoặc EMBEDDER=fake)");
    return;
  }
  await boss.work(QUEUE.process, { localConcurrency: 1 }, async () => {
    // The daemon caps the number of batches per run; the CLI `process` command runs until done.
    await runProcess({
      ...processDeps,
      maxBatches: env.processMaxBatches,
      maxCluster: env.processMaxCluster,
    });
  });
  log.info("đang nhận job", { queue: QUEUE.process, embedder: processDeps.embedder.model });
}
