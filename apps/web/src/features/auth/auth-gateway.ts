/** Sign-in and invite calls behind one swappable object, so the preview can fake them. */
import { authClient } from "../../lib/api.ts";

/** Error code of an auth or invite call (`{ "error": … }`), or `failed` when the answer has none. */
export class AuthError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(`auth ${status} ${code}`);
  }
}

export type AcceptInvite = { email: string; password: string; name?: string };

export type AuthGateway = {
  signInSocial(provider: string): Promise<void>;
  signInEmail(email: string, password: string): Promise<void>;
  checkInvite(token: string): Promise<{ emailHint: string }>;
  acceptInvite(token: string, body: AcceptInvite): Promise<void>;
  /** After a sign-in that set the session cookie: load the app from a clean state. */
  enter(): void;
};

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/invite/${path}`, { credentials: "same-origin", ...init });
  const data = (await res.json().catch(() => null)) as { error?: string } | null;
  if (!res.ok) throw new AuthError(res.status, data?.error ?? "failed");
  return data as T;
}

const live: AuthGateway = {
  async signInSocial(provider) {
    await authClient.signIn.social({ provider, callbackURL: "/" });
  },
  async signInEmail(email, password) {
    const { error } = await authClient.signIn.email({ email, password });
    if (error) throw new AuthError(error.status, error.code ?? "failed");
  },
  checkInvite: (token) => call(encodeURIComponent(token)),
  async acceptInvite(token, body) {
    await call(`${encodeURIComponent(token)}/accept`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  },
  enter: () => window.location.assign("/"),
};

let current = live;
export const authGateway = (): AuthGateway => current;
export const setAuthGateway = (g: AuthGateway): void => {
  current = g;
};
export const resetAuthGateway = (): void => {
  current = live;
};
