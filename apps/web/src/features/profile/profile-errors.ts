import { strings } from "../../lib/strings.vi.ts";
import { ProfileError } from "./profile-client.ts";

export function errorText(error: unknown): string {
  const t = strings.profile.errors;
  const code = error instanceof ProfileError ? error.code : "";
  return t[code as keyof typeof t] ?? t.failed;
}
