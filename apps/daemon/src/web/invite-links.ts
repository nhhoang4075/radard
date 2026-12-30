/**
 * One-time invite links. An invite row (see `invites.ts`) may carry a link token: only its SHA-256 is stored, the token
 * itself is shown once to the owner who creates (or regenerates) it. The link expires; the invite does not.
 *
 * Statuses (derived, never stored): `pending` (not used, link still valid or the invite has no link), `expired` (not used, link
 * past its time), `used` (the invitee signed up).
 */
import { randomBytes } from "node:crypto";
import { sha256 } from "@radard/core";
import { type Database, invites, llmCalls, profile, user, userRoles } from "@radard/db";
import { and, desc, eq, gt, gte, isNull, lt, sql } from "drizzle-orm";
import { normalizeEmail } from "./email.ts";
import type { InviteRole } from "./invites.ts";

export const DEFAULT_INVITE_TTL_HOURS = 168; // 7 days
/** Wrong-email attempts after which a link is dead until the owner makes a new one. */
export const MAX_INVITE_ATTEMPTS = 5;

export type InviteStatus = "pending" | "expired" | "used";

export class InviteError extends Error {
  constructor(readonly code: "bad_email" | "already_invited" | "already_used" | "not_found") {
    super(code);
  }
}

/** 32 random bytes, URL-safe. */
export const newInviteToken = () => randomBytes(32).toString("base64url");
export const hashInviteToken = (token: string) => sha256(token);

const expiry = (now: Date, ttlHours: number) => new Date(now.getTime() + ttlHours * 3_600_000);

export function inviteStatus(
  row: { usedAt: Date | null; tokenHash: string | null; tokenExpiresAt: Date | null },
  now: Date,
): InviteStatus {
  if (row.usedAt) return "used";
  if (row.tokenHash && row.tokenExpiresAt && row.tokenExpiresAt <= now) return "expired";
  return "pending";
}

export interface CreatedInvite {
  id: number;
  email: string;
  role: InviteRole;
  token: string;
  expiresAt: Date;
}

/** New invite with a link. An email that already has an invite is refused (use `regenerateInviteLink`). */
export async function createInviteWithLink(
  db: Database,
  o: {
    email: string;
    role: InviteRole;
    invitedByProfileId: number | null;
    now: Date;
    ttlHours?: number;
  },
): Promise<CreatedInvite> {
  const email = normalizeEmail(o.email);
  if (!email) throw new InviteError("bad_email");
  const token = newInviteToken();
  const expiresAt = expiry(o.now, o.ttlHours ?? DEFAULT_INVITE_TTL_HOURS);
  const rows = await db
    .insert(invites)
    .values({
      email,
      role: o.role,
      invitedByProfileId: o.invitedByProfileId,
      tokenHash: hashInviteToken(token),
      tokenExpiresAt: expiresAt,
    })
    .onConflictDoNothing()
    .returning({ id: invites.id });
  const row = rows[0];
  if (!row) throw new InviteError("already_invited");
  return { id: row.id, email, role: o.role, token, expiresAt };
}

/** Replaces the link of an UNUSED invite (the old link stops working at once). */
export async function regenerateInviteLink(
  db: Database,
  o: { id: number; now: Date; ttlHours?: number },
): Promise<CreatedInvite> {
  const token = newInviteToken();
  const expiresAt = expiry(o.now, o.ttlHours ?? DEFAULT_INVITE_TTL_HOURS);
  const rows = await db
    .update(invites)
    .set({ tokenHash: hashInviteToken(token), tokenExpiresAt: expiresAt, failedAttempts: 0 })
    .where(and(eq(invites.id, o.id), isNull(invites.usedAt)))
    .returning({ id: invites.id, email: invites.email, role: invites.role });
  const row = rows[0];
  if (!row) {
    const [exists] = await db.select({ id: invites.id }).from(invites).where(eq(invites.id, o.id));
    throw new InviteError(exists ? "already_used" : "not_found");
  }
  return {
    id: row.id,
    email: row.email,
    role: row.role === "owner" ? "owner" : "member",
    token,
    expiresAt,
  };
}

/** The unused invite behind a token, or `null` (unknown, used, revoked and expired are indistinguishable on purpose). */
export async function findInviteByToken(
  db: Database,
  token: string,
  now: Date,
): Promise<{ id: number; email: string; role: InviteRole } | null> {
  if (token.length < 20 || token.length > 100) return null;
  const [row] = await db
    .select({ id: invites.id, email: invites.email, role: invites.role })
    .from(invites)
    .where(
      and(
        eq(invites.tokenHash, hashInviteToken(token)),
        isNull(invites.usedAt),
        gt(invites.tokenExpiresAt, now),
        lt(invites.failedAttempts, MAX_INVITE_ATTEMPTS),
      ),
    )
    .limit(1);
  return row
    ? { id: row.id, email: row.email, role: row.role === "owner" ? "owner" : "member" }
    : null;
}

export interface InviteListItem {
  id: number;
  email: string;
  role: InviteRole;
  status: InviteStatus;
  hasLink: boolean;
  createdAt: Date;
  usedAt: Date | null;
  linkExpiresAt: Date | null;
  /** Model spend of the last 7 days (USD), only for invitees who signed up. */
  spend7dUsd: number | null;
}

export async function listInvitesWithStatus(db: Database, now: Date): Promise<InviteListItem[]> {
  const since = new Date(now.getTime() - 7 * 86_400_000);
  const rows = await db
    .select({
      id: invites.id,
      email: invites.email,
      role: invites.role,
      createdAt: invites.createdAt,
      usedAt: invites.usedAt,
      tokenHash: invites.tokenHash,
      tokenExpiresAt: invites.tokenExpiresAt,
      userId: user.id,
      profileId: profile.id,
    })
    .from(invites)
    .leftJoin(user, eq(user.email, invites.email))
    .leftJoin(profile, eq(profile.userId, user.id))
    .orderBy(desc(invites.id));
  const spend = await db
    .select({ profileId: llmCalls.profileId, total: sql<number>`sum(${llmCalls.costUsd})::float` })
    .from(llmCalls)
    .where(and(gte(llmCalls.at, since), sql`${llmCalls.profileId} is not null`))
    .groupBy(llmCalls.profileId);
  const byProfile = new Map(spend.map((s) => [s.profileId, Number(s.total)]));
  return rows.map((r) => ({
    id: r.id,
    email: r.email,
    role: r.role === "owner" ? "owner" : "member",
    status: inviteStatus(r, now),
    hasLink: r.tokenHash !== null,
    createdAt: r.createdAt,
    usedAt: r.usedAt,
    linkExpiresAt: r.tokenExpiresAt,
    spend7dUsd: r.profileId === null ? null : (byProfile.get(r.profileId) ?? 0),
  }));
}

/**
 * Reserves one attempt on the invite behind a token in a single statement, so parallel guesses cannot overshoot the cap:
 * the row is returned only while attempts are below `MAX_INVITE_ATTEMPTS`, and each call that gets it has used one up.
 * Give the attempt back with `refundAttempt` once the email turns out to be right.
 */
export async function reserveInviteAttempt(
  db: Database,
  token: string,
  now: Date,
): Promise<{ id: number; email: string; role: InviteRole; attemptsLeft: number } | null> {
  if (token.length < 20 || token.length > 100) return null;
  const [row] = await db
    .update(invites)
    .set({ failedAttempts: sql`${invites.failedAttempts} + 1` })
    .where(
      and(
        eq(invites.tokenHash, hashInviteToken(token)),
        isNull(invites.usedAt),
        gt(invites.tokenExpiresAt, now),
        lt(invites.failedAttempts, MAX_INVITE_ATTEMPTS),
      ),
    )
    .returning({
      id: invites.id,
      email: invites.email,
      role: invites.role,
      n: invites.failedAttempts,
    });
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    role: row.role === "owner" ? "owner" : "member",
    attemptsLeft: Math.max(0, MAX_INVITE_ATTEMPTS - row.n),
  };
}

export async function refundAttempt(db: Database, id: number): Promise<void> {
  await db
    .update(invites)
    .set({ failedAttempts: sql`greatest(${invites.failedAttempts} - 1, 0)` })
    .where(eq(invites.id, id));
}

/** Whether the email belongs to an owner (the UI must not offer revoke for them). */
export async function isOwnerEmail(db: Database, email: string): Promise<boolean> {
  const [row] = await db
    .select({ id: user.id })
    .from(user)
    .innerJoin(userRoles, eq(userRoles.userId, user.id))
    .where(and(eq(user.email, email), eq(userRoles.role, "owner")))
    .limit(1);
  return row !== undefined;
}
