/** `web` role: opens the HTTP port serving `/healthz`, `/o/:token`, `/api/*` (sign-in required) and the build files of `apps/web`. */

import {
  createLogger,
  type DecisionProvider,
  type EmbeddingProvider,
  type LlmProvider,
  type Notifier,
} from "@radard/core";
import type { Database } from "@radard/db";
import { createWebApp } from "../web/app.ts";
import { createAuth } from "../web/auth.ts";
import { loadAuthConfig, type RawAuthEnv, type SocialProviderId } from "../web/auth-config.ts";
import type { ChatConfig } from "../web/routes/chat.ts";
import type { EnqueueFeedBuild } from "../web/routes/feed.ts";
import type { EnqueueFetch } from "../web/routes/sources.ts";

const log = createLogger("web");

export function startWeb(opts: {
  db: Database;
  port: number;
  secret: string | undefined;
  auth: RawAuthEnv;
  /** Model that writes "Với tôi?"; if missing, `POST /api/events/:id/for-me` returns 503. */
  llm?: LlmProvider | null;
  /** Embedder and decision model of the Profile page; without them, suggestions return 503. */
  embedder?: EmbeddingProvider | null;
  decider?: DecisionProvider | null;
  forMeDailyLimit?: number;
  search?: { dailyLimit?: number; burstPerMinute?: number };
  userDailyBudgetUsd?: number;
  inviteTtlHours?: number;
  /** `KNOWLEDGE_EXTRACT=1`, shown on the pipeline page. */
  knowledgeEnabled?: boolean;
  /** Telegram notifier used to refresh the buttons of sent messages after web feedback; absent without a bot token. */
  notifier?: Notifier | null;
  /** Queues a fetch job for "run" on the Sources page. */
  enqueueFetch?: EnqueueFetch;
  /** Queues the build of a profile's first feed snapshot (web feed with no snapshot yet). */
  enqueueFeedBuild?: EnqueueFeedBuild;
  /** Q&A chatbot wiring; absent means POST /api/chat returns 503. */
  chat?: ChatConfig;
}): () => Promise<void> {
  if (!opts.secret) log.warn("chưa đặt LINK_SECRET: route /o/* trả 404 cho mọi token");
  const { config, problems } = loadAuthConfig(opts.auth);
  for (const p of problems) log.warn(`đăng nhập: ${p}`);
  if (!config) log.warn("đăng nhập tắt: mọi /api/* trả 503 cho tới khi cấu hình đủ");
  const auth = config
    ? {
        auth: createAuth({ db: opts.db, config }),
        providers: Object.keys(config.providers) as SocialProviderId[],
      }
    : null;
  const { app, idle } = createWebApp({
    db: opts.db,
    secret: opts.secret,
    auth,
    llm: opts.llm ?? null,
    embedder: opts.embedder ?? null,
    decider: opts.decider ?? null,
    notifier: opts.notifier ?? null,
    knowledgeEnabled: opts.knowledgeEnabled ?? false,
    ...(opts.enqueueFetch ? { enqueueFetch: opts.enqueueFetch } : {}),
    ...(opts.enqueueFeedBuild ? { enqueueFeedBuild: opts.enqueueFeedBuild } : {}),
    ...(opts.chat ? { chat: opts.chat } : {}),
    ...(opts.forMeDailyLimit === undefined ? {} : { forMeDailyLimit: opts.forMeDailyLimit }),
    ...(opts.search ? { search: opts.search } : {}),
    ...(opts.inviteTtlHours === undefined ? {} : { inviteTtlHours: opts.inviteTtlHours }),
    ...(opts.userDailyBudgetUsd === undefined
      ? {}
      : { userDailyBudgetUsd: opts.userDailyBudgetUsd }),
  });
  const server = Bun.serve({ port: opts.port, fetch: app.fetch });
  log.info("web đang nghe", { port: server.port });
  return async () => {
    await server.stop();
    await idle();
  };
}
