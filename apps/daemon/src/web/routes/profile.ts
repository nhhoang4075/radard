/**
 * Profile page API (docs/profile-api.md): the same profile service as /profile on Telegram, for the session's
 * profile only. Mounted AFTER `sessionMiddleware`.
 */
import {
  createLogger,
  DEFAULT_RANK_CONFIG,
  type DecisionProvider,
  type EmbeddingProvider,
  FIXED_JSON_INSTRUCTION,
  type LlmProvider,
  type ProposedTopicItem,
  TASTE_TEXT_CHARS,
  type TopicHandlers,
  type TopicItem,
} from "@radard/core";
import { type Database, profile, profileChannels } from "@radard/db";
import { eq } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { z } from "zod";
import { DIGEST_HOUR_VN } from "../../jobs/digest.ts";
import { profileHandlers, refresher, topicHandlers } from "../../jobs/profile-service.ts";
import { setTasteText } from "../../jobs/taste-score.ts";
import { readJsonBody } from "../lib/body.ts";
import type { SessionEnv } from "../middleware/session.ts";

const log = createLogger("web:profile");

/** Paid actions per profile per day (Vietnam time). Telegram has no cap; the web must have one. */
export const PROFILE_DAILY_LIMITS = { describe: 10, suggest: 10, draft: 10 };
type Paid = keyof typeof PROFILE_DAILY_LIMITS;

/** Same lifetime as a suggestion message on Telegram (`SUGGEST_TTL_MS`). */
const TTL_MS = 24 * 60 * 60_000;
const VN_OFFSET_MS = 7 * 3_600_000;

/** Longest taste text; the request body limit leaves room for 3-byte Vietnamese characters. */
export const TASTE_MAX_CHARS = 8000;
const TASTE_BODY_BYTES = 48 * 1024;
const tasteBody = z.object({ text: z.string() });

const descriptionBody = z.object({ description: z.string().trim().min(1).max(4000) });
const draftBody = z.object({
  label: z.string().trim().min(1).max(60),
  description: z.string().trim().min(1).max(1000),
});
const keys = z.array(z.string().max(60)).max(100).default([]);
const saveBody = z.object({
  on: keys,
  off: keys,
  suggestionId: z.string().max(60).optional(),
  add: keys,
  drafts: keys,
});

interface Draft {
  label: string;
  description: string;
  embedText: string;
  expiresAt: number;
}

/** In-memory state of one profile: what the server proposed (so Save never trusts client text) and today's counts. */
interface State {
  day: string;
  used: Record<Paid, number>;
  suggestion?: { id: string; added: Map<string, ProposedTopicItem>; expiresAt: number };
  drafts: Map<string, Draft>;
}

async function body<T>(c: Context<SessionEnv>, schema: z.ZodType<T>) {
  const read = await readJsonBody(c);
  if (!read.ok) {
    const error = read.status === 413 ? "too_large" : "bad_request";
    return { res: c.json({ error }, read.status) };
  }
  const parsed = schema.safeParse(read.value);
  if (!parsed.success) return { res: c.json({ error: "bad_request" }, 400) };
  return { data: parsed.data };
}

/** Takes the proposals out of the state before writing; `release` puts them back. Ids must exist. */
function claim(s: State, suggestion: State["suggestion"], draftIds: string[], newKeys: string[]) {
  const drafts = draftIds.map((id) => [id, s.drafts.get(id) as Draft] as const);
  const added = newKeys.map((k) => [k, suggestion?.added.get(k) as ProposedTopicItem] as const);
  for (const [id] of drafts) s.drafts.delete(id);
  for (const [k] of added) suggestion?.added.delete(k);
  const release = () => {
    for (const [id, d] of drafts) s.drafts.set(id, d);
    for (const [k, t] of added) suggestion?.added.set(k, t);
  };
  return { drafts, added, release };
}

function hasDuplicateName(
  mine: TopicItem[],
  drafts: readonly (readonly [string, Draft])[],
): boolean {
  const names = new Set(mine.map((t) => t.label.toLowerCase()));
  return drafts.some(([, d]) => {
    const name = d.label.normalize("NFC").toLowerCase();
    if (names.has(name)) return true;
    names.add(name);
    return false;
  });
}

/** Own topics (`c:`) are switched one by one; the shared `apply` handles library topics and new ones. */
async function switchOwn(topics: TopicHandlers, mine: TopicItem[], on: string[], off: string[]) {
  for (const t of mine.filter((x) => x.key.startsWith("c:"))) {
    const want = on.includes(t.key) || (!off.includes(t.key) && t.chosen);
    if (want !== t.chosen) await topics.toggle(t.key);
  }
}

export function profileRoute(deps: {
  db: Database;
  llm: LlmProvider | null;
  embedder: EmbeddingProvider | null;
  decider: DecisionProvider | null;
  now?: () => Date;
}) {
  const now = deps.now ?? (() => new Date());
  const states = new Map<number, State>();
  const refresh = refresher(deps);

  const stateOf = (profileId: number): State => {
    const day = new Date(now().getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);
    let s = states.get(profileId);
    if (!s) {
      s = { day, used: { describe: 0, suggest: 0, draft: 0 }, drafts: new Map() };
      states.set(profileId, s);
    } else if (s.day !== day) {
      s.day = day;
      s.used = { describe: 0, suggest: 0, draft: 0 };
    }
    for (const [id, d] of s.drafts) if (d.expiresAt <= now().getTime()) s.drafts.delete(id);
    if (s.suggestion && s.suggestion.expiresAt <= now().getTime()) delete s.suggestion;
    return s;
  };

  /** Reserves one paid action before the call, so failed and parallel calls count too. */
  const spend = (s: State, kind: Paid): boolean => {
    if (s.used[kind] >= PROFILE_DAILY_LIMITS[kind]) return false;
    s.used[kind]++;
    return true;
  };

  const handlers = (profileId: number, llm: LlmProvider | null = deps.llm) => {
    const service = { ...deps, llm, profileId };
    return {
      profile: profileHandlers(service, refresh),
      topics: topicHandlers(service, refresh),
    };
  };

  return new Hono<SessionEnv>()
    .get("/", async (c) => {
      const profileId = c.get("profileId");
      const h = handlers(profileId);
      const [view, topics, channels] = await Promise.all([
        h.profile.get(),
        h.topics.list(),
        deps.db
          .select({ channel: profileChannels.channel, enabled: profileChannels.enabled })
          .from(profileChannels)
          .where(eq(profileChannels.profileId, profileId)),
      ]);
      const telegram = channels.filter((x) => x.channel === "telegram");
      let taste: Record<string, unknown> = {};
      if (c.get("isOwner") === true) {
        const [row] = await deps.db
          .select({ text: profile.tasteText })
          .from(profile)
          .where(eq(profile.id, profileId));
        taste = {
          taste: {
            text: row?.text ?? "",
            instruction: FIXED_JSON_INSTRUCTION,
            textChars: TASTE_TEXT_CHARS,
            maxChars: TASTE_MAX_CHARS,
          },
        };
      }
      return c.json({
        ...view,
        ...taste,
        topics,
        channels: [
          {
            channel: "telegram",
            connected: telegram.length > 0,
            enabled: telegram.some((x) => x.enabled),
          },
        ],
        digest: { hourVn: DIGEST_HOUR_VN, maxItems: DEFAULT_RANK_CONFIG.notify.maxItems },
      });
    })
    .put("/taste", async (c) => {
      // The text becomes the system prompt of the paid daily scoring: owners only. Saving calls no model.
      if (c.get("isOwner") !== true) return c.json({ error: "forbidden" }, 403);
      const read = await readJsonBody(c, TASTE_BODY_BYTES);
      if (!read.ok) {
        return c.json({ error: read.status === 413 ? "too_large" : "bad_request" }, read.status);
      }
      const parsed = tasteBody.safeParse(read.value);
      const text = parsed.success ? parsed.data.text.trim() : "";
      if (!text) return c.json({ error: "bad_request" }, 400);
      if (text.length > TASTE_MAX_CHARS) return c.json({ error: "too_large" }, 413);
      await setTasteText(deps.db, c.get("profileId"), text);
      return c.json({ text });
    })
    .put("/description", async (c) => {
      const b = await body(c, descriptionBody);
      if (b.res) return b.res;
      const profileId = c.get("profileId");
      const allowed = deps.llm !== null && spend(stateOf(profileId), "describe");
      // Without a model call the service still saves the user's words and keeps the old context.
      const h = handlers(profileId, allowed ? deps.llm : null);
      const { rewritten } = await h.profile.saveDescription(b.data.description);
      const reason = deps.llm !== null && !allowed ? "limit_reached" : "unavailable";
      return c.json({
        ...(await h.profile.get()),
        rewritten,
        ...(rewritten ? {} : { reason }),
      });
    })
    .post("/suggestions", async (c) => {
      const profileId = c.get("profileId");
      const h = handlers(profileId);
      if (!(await h.profile.get()).promptContext) return c.json({ error: "no_description" }, 409);
      // Library scoring needs the decision model; do not charge the daily count without it.
      if (!deps.decider) return c.json({ error: "suggest_unavailable" }, 503);
      const s = stateOf(profileId);
      if (!spend(s, "suggest")) return c.json({ error: "limit_reached" }, 429);
      const found = await h.profile.suggest().catch((err) => {
        log.error("gợi ý chủ đề lỗi", { error: err instanceof Error ? err.name : "unknown" });
        return null;
      });
      if (!found) return c.json({ error: "suggest_unavailable" }, 503);
      const suggestion = {
        id: crypto.randomUUID(),
        added: new Map(found.newTopics.map((t, i) => [`n:${i}`, t])),
        expiresAt: now().getTime() + TTL_MS,
      };
      s.suggestion = suggestion;
      return c.json({
        suggestionId: suggestion.id,
        topics: found.topics,
        newTopics: [...suggestion.added].map(([key, t]) => ({ key, label: t.label, why: t.why })),
      });
    })
    .post("/topics/draft", async (c) => {
      const b = await body(c, draftBody);
      if (b.res) return b.res;
      if (!deps.llm) return c.json({ error: "draft_unavailable" }, 503);
      const profileId = c.get("profileId");
      const s = stateOf(profileId);
      if (!spend(s, "draft")) return c.json({ error: "limit_reached" }, 429);
      const { label, description } = b.data;
      let embedText: string;
      try {
        embedText = await handlers(profileId).topics.describe(label, description);
      } catch (err) {
        log.warn("viết câu mô tả lỗi", { error: err instanceof Error ? err.name : "unknown" });
        return c.json({ error: "draft_unavailable" }, 503);
      }
      const draftId = crypto.randomUUID();
      s.drafts.set(draftId, { label, description, embedText, expiresAt: now().getTime() + TTL_MS });
      return c.json({ draftId, label, description, embedText });
    })
    .put("/topics", async (c) => {
      const b = await body(c, saveBody);
      if (b.res) return b.res;
      const { on, off, suggestionId, add, drafts } = b.data;
      const profileId = c.get("profileId");
      const h = handlers(profileId);
      const mine = await h.topics.list();
      const known = new Set(mine.map((t) => t.key));
      if (![...on, ...off].every((k) => known.has(k))) return c.json({ error: "bad_request" }, 400);

      // From here to the claim below there is no await: two identical Saves cannot both create a topic.
      const s = stateOf(profileId);
      const suggestion = s.suggestion?.id === suggestionId ? s.suggestion : undefined;
      const newKeys = [...new Set(add)];
      const draftIds = [...new Set(drafts)];
      if (
        !newKeys.every((k) => suggestion?.added.has(k)) ||
        !draftIds.every((id) => s.drafts.has(id))
      ) {
        return c.json({ error: "expired" }, 409);
      }
      const claimed = claim(s, suggestion, draftIds, newKeys);
      if (hasDuplicateName(mine, claimed.drafts)) {
        claimed.release();
        return c.json({ error: "duplicate_topic" }, 409);
      }

      try {
        for (const [, d] of claimed.drafts) await h.topics.addCustom(d);
        await switchOwn(h.topics, mine, on, off);
        const followed = await h.profile.apply(
          on,
          off,
          claimed.added.map(([, t]) => t),
        );
        return c.json({ followed, topics: await h.topics.list() });
      } catch (err) {
        // Give the proposals back so the user can press Save again; creating twice is rejected by name.
        claimed.release();
        log.error("lưu chủ đề lỗi", { error: err instanceof Error ? err.name : "unknown" });
        return c.json({ error: "save_failed" }, 500);
      }
    });
}
