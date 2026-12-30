export type Role = "member" | "owner";

/** One row of `GET /api/admin/invites`. */
export type Invite = {
  id: number;
  email: string;
  role: Role;
  status: "pending" | "expired" | "used";
  hasLink: boolean;
  createdAt: string;
  usedAt: string | null;
  linkExpiresAt: string | null;
  spend7dUsd: number | null;
};

/** Answer of create and of "new link". The server shows the url only here. */
export type InviteLink = { id: number; url: string; expiresAt: string };

/** Answer of a password reset; also shown once. */
export type ResetLink = { url: string; expiresAt: string };
