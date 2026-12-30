/**
 * Invite management for owners (mounted at `admin/invites` under the API, after the session middleware). The link is returned ONCE, in
 * the answer of the call that creates or regenerates it; the list never shows it again (only a hash is stored).
 *
 *   GET    /admin/invites              list with status and last-7-days spend
 *   POST   /admin/invites              { email, role? }  create an invite with a link
 *   POST   /admin/invites/:id/link     new link for an unused invite (the old one stops working)
 *   POST   /admin/invites/:id/reset        one-time password reset link for a member who already signed up (1 hour)
 *   DELETE /admin/invites/:id          revoke: removes an unused invite, or the account of a used one (the profile data stays)
 */
import { createLogger } from "@radard/core";
import { type Database, invites, user } from "@radard/db";
import { eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { Auth } from "../auth.ts";
import {
  createInviteWithLink,
  InviteError,
  isOwnerEmail,
  listInvitesWithStatus,
  newInviteToken,
  regenerateInviteLink,
} from "../invite-links.ts";
import { revokeInvite } from "../invites.ts";
import { readJsonBody } from "../lib/body.ts";
import { ownerOnly } from "../middleware/owner-only.ts";
import type { SessionEnv } from "../middleware/session.ts";
import { dropResetLinks } from "../reset-links.ts";

const log = createLogger("web:admin-invites");

const createBody = z.strictObject({
  email: z.string().trim().min(3).max(254),
  role: z.enum(["member", "owner"]).default("member"),
});

/** How long a password reset link works. */
export const RESET_LINK_TTL_MS = 3_600_000;

export function adminInvitesRoute(deps: {
  db: Database;
  auth: Auth;
  /** Public address of the app, without a trailing slash: the link is `<baseUrl>/invite/<token>`. */
  baseUrl: string;
  ttlHours?: number;
  now?: () => Date;
}) {
  const now = deps.now ?? (() => new Date());
  const linkOf = (token: string) => `${deps.baseUrl}/invite/${token}`;
  const ttl = deps.ttlHours === undefined ? {} : { ttlHours: deps.ttlHours };

  return new Hono<SessionEnv>()
    .use("*", ownerOnly())
    .get("/", async (c) => c.json({ invites: await listInvitesWithStatus(deps.db, now()) }))
    .post("/", async (c) => {
      const raw = await readJsonBody(c);
      if (!raw.ok) return c.json({ error: "bad_request" }, raw.status);
      const body = createBody.safeParse(raw.value);
      if (!body.success) return c.json({ error: "bad_request" }, 400);
      try {
        const made = await createInviteWithLink(deps.db, {
          email: body.data.email,
          role: body.data.role,
          invitedByProfileId: c.get("profileId"),
          now: now(),
          ...ttl,
        });
        log.info("đã tạo lời mời", { inviteId: made.id, role: made.role, by: c.get("profileId") });
        return c.json(
          {
            id: made.id,
            email: made.email,
            role: made.role,
            url: linkOf(made.token),
            expiresAt: made.expiresAt,
          },
          201,
        );
      } catch (err) {
        if (err instanceof InviteError) {
          return c.json({ error: err.code }, err.code === "bad_email" ? 400 : 409);
        }
        throw err;
      }
    })
    .post("/:id/link", async (c) => {
      const id = Number(c.req.param("id"));
      if (!Number.isInteger(id) || id < 1) return c.json({ error: "bad_request" }, 400);
      try {
        const made = await regenerateInviteLink(deps.db, { id, now: now(), ...ttl });
        log.info("đã tạo lại đường dẫn mời", { inviteId: id, by: c.get("profileId") });
        return c.json({ id: made.id, url: linkOf(made.token), expiresAt: made.expiresAt });
      } catch (err) {
        if (err instanceof InviteError) {
          return c.json({ error: err.code }, err.code === "not_found" ? 404 : 409);
        }
        throw err;
      }
    })
    .post("/:id/reset", async (c) => {
      const id = Number(c.req.param("id"));
      if (!Number.isInteger(id) || id < 1) return c.json({ error: "bad_request" }, 400);
      const [row] = await deps.db
        .select({ email: invites.email, usedAt: invites.usedAt })
        .from(invites)
        .where(eq(invites.id, id));
      if (!row) return c.json({ error: "not_found" }, 404);
      if (await isOwnerEmail(deps.db, row.email)) return c.json({ error: "owner_protected" }, 409);
      const [account] = row.usedAt
        ? await deps.db.select({ id: user.id }).from(user).where(eq(user.email, row.email))
        : [];
      if (!account) return c.json({ error: "not_used" }, 409);
      // The reset page calls Better Auth's own reset endpoint, which consumes this entry (one use) and, because
      // `revokeSessionsOnPasswordReset` is on, signs the user out everywhere once the new password is set.
      const token = newInviteToken();
      const expiresAt = new Date(now().getTime() + RESET_LINK_TTL_MS);
      const ctx = await deps.auth.$context;
      // One live link per user: under a per-user lock, drop earlier links, then store the new one, so parallel requests
      // cannot leave two behind.
      await deps.db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`reset:${account.id}`}))`);
        await dropResetLinks(tx, account.id);
        await ctx.internalAdapter.createVerificationValue({
          identifier: `reset-password:${token}`,
          value: account.id,
          expiresAt,
        });
      });
      log.info("đã tạo đường dẫn đặt lại mật khẩu", { inviteId: id, by: c.get("profileId") });
      return c.json({ url: `${deps.baseUrl}/reset/${token}`, expiresAt });
    })
    .delete("/:id", async (c) => {
      const id = Number(c.req.param("id"));
      if (!Number.isInteger(id) || id < 1) return c.json({ error: "bad_request" }, 400);
      const [row] = await deps.db
        .select({ email: invites.email })
        .from(invites)
        .where(eq(invites.id, id));
      if (!row) return c.json({ error: "not_found" }, 404);
      if (await isOwnerEmail(deps.db, row.email)) return c.json({ error: "owner_protected" }, 409);
      const out = await revokeInvite(deps.db, row.email);
      log.info("đã thu hồi lời mời", {
        inviteId: id,
        userRemoved: out.userRemoved,
        by: c.get("profileId"),
      });
      return c.body(null, 204);
    });
}
