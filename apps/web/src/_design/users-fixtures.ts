/** Invented rows and link for the users preview. */
import type { Invite, InviteLink, ResetLink } from "../features/users/types.ts";

const row = (i: Partial<Invite> & Pick<Invite, "id" | "email" | "status">): Invite => ({
  role: "member",
  hasLink: i.status === "pending",
  createdAt: "2026-12-28T03:10:00.000Z",
  usedAt: null,
  linkExpiresAt: "2027-01-03T03:10:00.000Z",
  spend7dUsd: null,
  ...i,
});

export const DEMO_INVITES: Invite[] = [
  row({
    id: 1,
    email: "chu.du.an@example.com",
    role: "owner",
    status: "used",
    createdAt: "2026-11-30T09:00:00.000Z",
    usedAt: "2026-12-01T02:00:00.000Z",
    spend7dUsd: 1.42,
  }),
  row({
    id: 2,
    email: "minh.tran@example.com",
    status: "used",
    usedAt: "2026-12-29T08:30:00.000Z",
    spend7dUsd: 0.18,
  }),
  row({ id: 3, email: "lan.pham@example.com", status: "pending" }),
  row({ id: 4, email: "quang.le@example.com", status: "expired" }),
];

export const DEMO_LINK: InviteLink = {
  id: 3,
  url: "https://radard.example.com/invite/8f3c1a7e5b2d4096a1c7e9f0b3d5a281",
  expiresAt: "2027-01-03T03:10:00.000Z",
};

export const DEMO_RESET: ResetLink = {
  url: "https://radard.example.com/reset/5b1e9c7a2f4d8036b4a9d1c6e8f2a7b3",
  expiresAt: "2026-12-31T04:10:00.000Z",
};
