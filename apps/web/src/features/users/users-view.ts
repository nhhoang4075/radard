/** Pure rules of the users table: badge, spend, dates, allowed actions and error texts. */
import { formatDateTime } from "../../lib/format.ts";
import { strings } from "../../lib/strings.vi.ts";
import type { BadgeStatus } from "../../ui/badge/index.ts";
import type { Invite } from "./types.ts";
import { UsersError } from "./users-client.ts";

const t = strings.users;

const BADGES = { pending: "off", expired: "warn", used: "ok" } as const;

export const statusOf = (i: Invite): [BadgeStatus, string] => [
  BADGES[i.status],
  t.status[i.status],
];

export const spendText = (i: Invite): string =>
  i.status !== "used" || i.spend7dUsd === null
    ? "—"
    : i.spend7dUsd.toLocaleString("vi-VN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });

/** The date column: when they joined, else when they were invited; a waiting link also says when it ends. */
export const dateOf = (i: Invite): { main: string; sub: string | null } => {
  if (i.usedAt) return { main: t.joined(formatDateTime(i.usedAt)), sub: null };
  const waiting = i.status === "pending" && i.linkExpiresAt;
  return {
    main: t.invited(formatDateTime(i.createdAt)),
    sub: waiting ? t.linkUntil(formatDateTime(waiting)) : null,
  };
};

/**
 * An owner who has joined has no action. A joined member can only have the password reset or be revoked; an invite not
 * yet used (any role) can get a new link or be revoked.
 */
export const actionsOf = (i: Invite): { newLink: boolean; reset: boolean; revoke: boolean } => {
  const used = i.status === "used";
  const locked = used && i.role === "owner";
  return { newLink: !used, reset: used && !locked, revoke: !locked };
};

export function usersErrorText(e: unknown): string {
  const code = e instanceof UsersError ? e.code : "";
  return Object.hasOwn(t.errors, code) ? t.errors[code as keyof typeof t.errors] : t.errors.failed;
}
