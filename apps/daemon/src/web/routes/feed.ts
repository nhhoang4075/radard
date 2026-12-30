/**
 * Web feed (docs/cau-truc-web.html section 4). Mounted AFTER `sessionMiddleware`; `profileId` is taken only from the session context
 * session. No SQL here: every query is a function in @radard/db that requires `profileId`.
 *
 *   GET /api/feed?date=&cursor=&limit=  → 200 { snapshotId, date, total, intro, eventCount, items[], nextCursor }
 *                                          · 404 { error: "no_snapshot", state } · 400
 *       `state` (only when no snapshot exists at all, no `date` asked): "building" = the first build was just queued or is
 *       running, ask again in a few seconds; "no_topics" = the profile has no enabled topic, nothing to build;
 *       "unavailable" = it could be built but no queue is wired here.
 *   GET /api/feed/dates                 → 200 { dates: [{ date, snapshotId, itemCount }] } (max 60)
 */
import {
  type Database,
  feedDates,
  feedItemsView,
  feedSnapshotOnDate,
  isFeedEligible,
  latestFeedSnapshot,
  snapshotIntroMeta,
  vnDate,
} from "@radard/db";
import { Hono } from "hono";
import { z } from "zod";
import { digestSlot } from "../../jobs/digest.ts";
import { type EntityRef, entitiesOfFeedItems } from "../../jobs/knowledge-read.ts";
import type { SessionEnv } from "../middleware/session.ts";

const query = z.object({
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  cursor: z.string().max(200).optional(),
  limit: z
    .string()
    .regex(/^\d{1,3}$/)
    .transform(Number)
    .pipe(z.number().int().min(1).max(50))
    .optional(),
});

/** The cursor is not transparent to the client: it is bound to a snapshot so it cannot be used for another day by mistake. */
export function encodeCursor(snapshotId: number, after: number): string {
  return Buffer.from(`c1:${snapshotId}:${after}`).toString("base64url");
}
export function decodeCursor(raw: string): { snapshotId: number; after: number } | null {
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(raw)) return null;
  const m = /^c1:(\d{1,15}):(\d{1,9})$/.exec(Buffer.from(raw, "base64url").toString("utf8"));
  if (!m) return null;
  const after = Number(m[2]);
  return after >= 1 ? { snapshotId: Number(m[1]), after } : null;
}

/** Queues the first snapshot build of a profile for `slot`; resolves `null` when the same build is already queued or recent. */
export type EnqueueFeedBuild = (profileId: number, slot: Date) => Promise<string | null>;

export function feedRoute(deps: {
  db: Database;
  enqueueFeedBuild?: EnqueueFeedBuild;
  now?: () => Date;
}) {
  const now = deps.now ?? (() => new Date());

  /** Why there is no feed yet, and starts the build when there is something to build. Never throws. */
  async function noSnapshotState(
    profileId: number,
  ): Promise<"building" | "no_topics" | "unavailable"> {
    if (!(await isFeedEligible(deps.db, profileId))) return "no_topics";
    if (!deps.enqueueFeedBuild) return "unavailable";
    try {
      await deps.enqueueFeedBuild(profileId, digestSlot(now()));
      return "building";
    } catch {
      return "unavailable";
    }
  }

  return new Hono<SessionEnv>()
    .get("/", async (c) => {
      const profileId = c.get("profileId");
      const q = query.safeParse(c.req.query());
      if (!q.success) return c.json({ error: "bad_request" }, 400);
      const cursor = q.data.cursor ? decodeCursor(q.data.cursor) : null;
      if (q.data.cursor && !cursor) return c.json({ error: "invalid_cursor" }, 400);

      const snap = q.data.date
        ? await feedSnapshotOnDate(deps.db, profileId, q.data.date)
        : await latestFeedSnapshot(deps.db, profileId);
      if (!snap) {
        // Only a profile with no snapshot at all gets a build; a past `date` without one is simply absent.
        if (q.data.date) return c.json({ error: "no_snapshot" }, 404);
        return c.json({ error: "no_snapshot", state: await noSnapshotState(profileId) }, 404);
      }
      if (cursor && cursor.snapshotId !== snap.id) return c.json({ error: "invalid_cursor" }, 400);

      const page = await feedItemsView(deps.db, {
        profileId,
        snapshotId: snap.id,
        ...(cursor ? { after: cursor.after } : {}),
        limit: q.data.limit ?? 10,
      });
      const entities = await entitiesOfFeedItems(
        deps.db,
        profileId,
        page.items.map((i) => i.feedItemId),
      );
      return c.json({
        snapshotId: snap.id,
        date: vnDate(snap.periodEnd),
        total: snap.itemCount ?? 0,
        ...snapshotIntroMeta(snap),
        // Always sent; optional in the client type, which also covers pages without knowledge data.
        items: page.items.map((i): typeof i & { entities?: EntityRef[] } => ({
          ...i,
          entities: entities.get(i.feedItemId) ?? [],
        })),
        nextCursor: page.nextAfter === null ? null : encodeCursor(snap.id, page.nextAfter),
      });
    })
    .get("/dates", async (c) =>
      c.json({ dates: await feedDates(deps.db, { profileId: c.get("profileId"), limit: 60 }) }),
    );
}
