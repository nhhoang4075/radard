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

export const datesText = (i: Invite): string =>
  i.usedAt
    ? t.invitedAndJoined(formatDateTime(i.createdAt), formatDateTime(i.usedAt))
    : t.invited(formatDateTime(i.createdAt));

/** Owner rows have no action; a used invite has no new link. */
export const actionsOf = (i: Invite): { newLink: boolean; revoke: boolean } => {
  const open = i.role !== "owner";
  return { newLink: open && i.status !== "used", revoke: open };
};

export function usersErrorText(e: unknown): string {
  const code = e instanceof UsersError ? e.code : "";
  return Object.hasOwn(t.errors, code) ? t.errors[code as keyof typeof t.errors] : t.errors.failed;
}
