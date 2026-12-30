/**
 * Bot role: receives 👍/👎 presses and topic-selection commands via chat (Telegram: long polling).
 * Only ONE instance runs per bot token: two instances long-polling together make Telegram return 409.
 */
import type { ChatChannel, ChatHandlers, ForMeEvent, ForMeResult } from "@radard/core";
import { deliveries, profileOf } from "@radard/db";
import { and, eq } from "drizzle-orm";
import { recordFeedback } from "../jobs/feedback.ts";
import { explainForProfile } from "../jobs/for-me.ts";
import {
  type ProfileDeps,
  profileHandlers,
  refresher,
  topicHandlers,
} from "../jobs/profile-service.ts";

export interface BotDeps extends ProfileDeps {
  /** Profile assigned to feedback that cannot be linked to any item. */
  profileId: number;
  /** "Với tôi?" quota per profile per day (default in `for-me.ts`). */
  forMeDailyLimit?: number;
  userDailyBudgetUsd?: number;
}

export { profileHandlers, topicHandlers };

/**
 * "Với tôi?" button on a Telegram message. The message must be a radard message sent to THIS profile (look up
 * `deliveries` by channel, recipient, item id AND `profile_id`); the item's event must also be in the profile's
 * feed (re-checked in `explainForProfile`). If not found, return `not_found`, no model call.
 */
export async function forMeFor(deps: BotDeps, ev: ForMeEvent): Promise<ForMeResult> {
  const [d] = await deps.db
    .select({ eventId: deliveries.eventId })
    .from(deliveries)
    .where(
      and(
        eq(deliveries.channel, ev.channel),
        eq(deliveries.recipient, ev.recipient),
        eq(deliveries.messageId, ev.messageId),
        eq(deliveries.profileId, deps.profileId),
      ),
    );
  if (!d || d.eventId === null) return { status: "not_found" };
  const r = await explainForProfile(
    {
      db: deps.db,
      llm: deps.llm,
      ...(deps.forMeDailyLimit === undefined ? {} : { dailyLimit: deps.forMeDailyLimit }),
      ...(deps.userDailyBudgetUsd === undefined
        ? {}
        : { userDailyBudgetUsd: deps.userDailyBudgetUsd }),
    },
    { profileId: deps.profileId, eventId: d.eventId },
  );
  return r.status === "ok" ? { status: "ok", text: r.text } : { status: r.status };
}

/** Handler of ONE profile: every query in it uses exactly this `profileId`. */
export function handlersFor(deps: BotDeps, refresh: () => void): ChatHandlers {
  return {
    onFeedback: (ev) => recordFeedback(deps.db, ev, deps.profileId),
    onForMe: (ev) => forMeFor(deps, ev),
    topics: topicHandlers(deps, refresh),
    profile: profileHandlers(deps, refresh),
  };
}

/** Shared bot tooling for all profiles: no `profileId`, each recipient attaches its own profile. */
export type BotBase = Omit<BotDeps, "profileId">;

/**
 * Recipient (chat id) → the handler of their profile via `profile_channels`. If not in the table (or
 * disabled), `null`: the channel ignores the update, and strangers cannot use the bot.
 */
export function chatResolver(base: BotBase, channel: string, refresh: () => void) {
  return async (recipient: string): Promise<{ scope: string; handlers: ChatHandlers } | null> => {
    const profileId = await profileOf(base.db, channel, recipient);
    if (profileId === null) return null;
    return { scope: String(profileId), handlers: handlersFor({ ...base, profileId }, refresh) };
  };
}

export async function startBot(base: BotBase, chat: ChatChannel): Promise<() => Promise<void>> {
  // One shared refresh chain (depends only on db and embedder): enabling topics from /topics and /profile
  // from anyone never runs embeddings concurrently.
  const refresh = refresher(base);
  await chat.start(chatResolver(base, chat.channel, refresh));
  return () => chat.stop();
}
