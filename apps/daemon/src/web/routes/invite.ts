/**
 * Public invite-link API (mounted BEFORE the session middleware, listed in the public routes of
 * `web-routes-rule.test.ts`). The token in the path is the only credential, so every answer for a bad token is the same 404.
 *
 *   GET  /api/invite/:token          { emailHint }                          does not consume the token (link previews are safe)
 *   POST /api/invite/:token/accept   { email, password, name? } → session   consumes it: creates the user with a password, signs in
 *
 * The link alone is not enough: the invitee must type the invited email again, so a leaked link is useless to anyone who
 * does not also know that address (the page only shows it partly hidden). The email is then trusted as verified, because the
 * owner typed it and sent the link to that person. Accepting creates the account through Better Auth's internal adapter; the normal
 * sign-up hooks still run (invite must be unused, a profile is created and the invite marked used), and the session comes
 * from Better Auth's own email sign-in, so cookies are set exactly as for any other login.
 */
import { createLogger } from "@radard/core";
import { type Database, invites } from "@radard/db";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { Auth } from "../auth.ts";
import { normalizeEmail } from "../email.ts";
import {
  findInviteByToken,
  hashInviteToken,
  refundAttempt,
  reserveInviteAttempt,
} from "../invite-links.ts";
import { readJsonBody } from "../lib/body.ts";
import { createRateLimiter, type RateLimiter } from "../rate-limit.ts";

const log = createLogger("web:invite");

export const MIN_PASSWORD_LENGTH = 10;
const MAX_PASSWORD_LENGTH = 128;

const acceptBody = z.strictObject({
  email: z.string().trim().min(3).max(254),
  password: z.string().min(MIN_PASSWORD_LENGTH).max(MAX_PASSWORD_LENGTH),
  name: z.string().trim().min(1).max(100).optional(),
});

/** `a***@gmail.com`: enough for the invitee to recognise the address, not enough to guess it. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at < 1) return "***";
  return `${email.slice(0, 1)}***${email.slice(at)}`;
}

/** The client address behind the platform proxy (the first hop of `x-forwarded-for`), or a shared bucket when absent. */
const clientKey = (h: Headers) => h.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";

export function inviteRoute(deps: {
  db: Database;
  auth: Auth;
  now?: () => Date;
  /** Replaces the default limiter (tests). */
  limiter?: RateLimiter;
}) {
  const now = deps.now ?? (() => new Date());
  // Per address: guessing a 256-bit token is hopeless, this only keeps the endpoint from being used as a free hasher or probe.
  const limiter = deps.limiter ?? createRateLimiter({ max: 20, windowMs: 60_000 });
  const tokenLimiter = createRateLimiter({ max: 10, windowMs: 60_000 });

  return new Hono()
    .get("/:token", async (c) => {
      const burst = limiter.hit(clientKey(c.req.raw.headers));
      if (!burst.ok) return c.json({ error: "rate_limited" }, 429);
      const found = await findInviteByToken(deps.db, c.req.param("token"), now());
      return found
        ? c.json({ emailHint: maskEmail(found.email) })
        : c.json({ error: "invalid_invite" }, 404);
    })
    .post("/:token/accept", async (c) => {
      const burst = limiter.hit(clientKey(c.req.raw.headers));
      if (!burst.ok) {
        c.header("Retry-After", String(burst.retryAfterSeconds));
        return c.json({ error: "rate_limited" }, 429);
      }
      const raw = await readJsonBody(c);
      if (!raw.ok) return c.json({ error: "bad_request" }, raw.status);
      const body = acceptBody.safeParse(raw.value);
      if (!body.success) return c.json({ error: "bad_request" }, 400);
      // Per link, whatever the client address says (that header can be spoofed): a burst on one token is cut at once.
      const tokenBurst = tokenLimiter.hit(hashInviteToken(c.req.param("token")));
      if (!tokenBurst.ok) {
        c.header("Retry-After", String(tokenBurst.retryAfterSeconds));
        return c.json({ error: "rate_limited" }, 429);
      }
      // One statement both checks the link and uses up an attempt, so parallel guesses cannot overshoot the cap.
      const found = await reserveInviteAttempt(deps.db, c.req.param("token"), now());
      if (!found) return c.json({ error: "invalid_invite" }, 404);
      // Wrong address: same answer as a bad link, the attempt stays used, and the token keeps working for the right person.
      if (normalizeEmail(body.data.email) !== found.email) {
        log.info("lời mời bị từ chối: sai email", {
          inviteId: found.id,
          attemptsLeft: found.attemptsLeft,
        });
        return c.json({ error: "invalid_invite" }, 404);
      }
      await refundAttempt(deps.db, found.id);

      const ctx = await deps.auth.$context;
      let userId: string | null = null;
      try {
        if (await ctx.internalAdapter.findUserByEmail(found.email)) {
          return c.json({ error: "account_exists" }, 409);
        }
        const created = await ctx.internalAdapter.createUser({
          email: found.email,
          name: body.data.name ?? found.email.split("@")[0] ?? found.email,
          emailVerified: true,
        });
        userId = created.id;
        await ctx.internalAdapter.linkAccount({
          userId: created.id,
          providerId: "credential",
          accountId: created.id,
          password: await ctx.password.hash(body.data.password),
        });
        const signedIn = await deps.auth.api.signInEmail({
          body: { email: found.email, password: body.data.password },
          headers: c.req.raw.headers,
          asResponse: true,
        });
        if (!signedIn.ok)
          throw new Error(`đăng nhập sau khi nhận lời mời lỗi (${signedIn.status})`);
        log.info("đã nhận lời mời", { inviteId: found.id, role: found.role });
        const headers = new Headers({ "content-type": "application/json" });
        for (const cookie of signedIn.headers.getSetCookie()) headers.append("set-cookie", cookie);
        return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
      } catch (err) {
        log.error("nhận lời mời lỗi", {
          inviteId: found.id,
          error: err instanceof Error ? err.name : "unknown",
        });
        // Undo a half-made account so the same link can be tried again. The invite is un-used only when this request's user
        // still existed: if the owner revoked the invite meanwhile (which deletes the user), it must stay revoked.
        if (userId) {
          const stillThere = (await ctx.internalAdapter.findUserById(userId)) !== null;
          await ctx.internalAdapter.deleteUser(userId).catch(() => undefined);
          if (stillThere) {
            await deps.db
              .update(invites)
              .set({ usedAt: null })
              .where(eq(invites.id, found.id))
              .catch(() => undefined);
          }
        }
        return c.json({ error: "accept_failed" }, 500);
      }
    });
}
