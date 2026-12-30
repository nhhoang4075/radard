import type { Invite, InviteLink, ResetLink, Role } from "./types.ts";

export class UsersError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(`users ${status} ${code}`);
  }
}

export type UsersClient = {
  list(): Promise<{ invites: Invite[] }>;
  create(body: { email: string; role: Role }): Promise<InviteLink>;
  newLink(id: number): Promise<InviteLink>;
  resetPassword(id: number): Promise<ResetLink>;
  revoke(id: number): Promise<void>;
};

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/admin/invites${path}`, {
    method,
    credentials: "same-origin",
    ...(body === undefined
      ? {}
      : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
  });
  const data = (await res.json().catch(() => null)) as { error?: string } | null;
  if (!res.ok) throw new UsersError(res.status, data?.error ?? "failed");
  return data as T;
}

const fetchUsers: UsersClient = {
  list: () => call("GET", ""),
  create: (body) => call("POST", "", body),
  newLink: (id) => call("POST", `/${id}/link`),
  resetPassword: (id) => call("POST", `/${id}/reset`),
  revoke: (id) => call("DELETE", `/${id}`),
};

let current = fetchUsers;
export const usersClient = (): UsersClient => current;
export const setUsersClient = (c: UsersClient): void => {
  current = c;
};
export const resetUsersClient = (): void => {
  current = fetchUsers;
};
