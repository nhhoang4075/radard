/** Pure rules of the sign-in and invite pages: which text an error gets, and the password length. */
import { strings } from "../../lib/strings.vi.ts";
import { AuthError } from "./auth-gateway.ts";

export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 128;

export const passwordOk = (p: string): boolean =>
  p.length >= PASSWORD_MIN && p.length <= PASSWORD_MAX;

/** A wrong address and a wrong password read the same; anything that is not a refusal reads "try later". */
export function signInErrorText(e: unknown): string {
  const refused = e instanceof AuthError && [400, 401, 403].includes(e.status);
  return refused ? strings.login.badCredentials : strings.login.unavailable;
}

export function acceptErrorText(e: unknown): string {
  const t = strings.invite.errors;
  const code = e instanceof AuthError ? e.code : "";
  return Object.hasOwn(t, code) ? t[code as keyof typeof t] : t.accept_failed;
}

/** Only `invalid_invite` means the link is dead; other failures of the check can be retried. */
export const isDeadInvite = (e: unknown): boolean =>
  e instanceof AuthError && e.code === "invalid_invite";

/** What stops the reset form from being sent; `undefined` when it can go. */
export function resetFormError(password: string, again: string): string | undefined {
  if (!passwordOk(password)) return strings.invite.errors.bad_request;
  return password === again ? undefined : strings.reset.mismatch;
}

/** The password was already checked here, so a refusal with 400 means the link is wrong or expired. */
export const isDeadReset = (e: unknown): boolean => e instanceof AuthError && e.status === 400;
