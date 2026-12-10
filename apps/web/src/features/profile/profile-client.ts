import type { Draft, Profile, SaveDescription, SaveTopics, Suggestions, Topic } from "./types.ts";

/** Error code of the API (`{ "error": … }`), or `failed` when there is none. */
export class ProfileError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(`profile ${status} ${code}`);
  }
}

export type ProfileClient = {
  get(): Promise<Profile>;
  saveDescription(description: string): Promise<SaveDescription>;
  saveTaste(text: string): Promise<{ text: string }>;
  suggest(): Promise<Suggestions>;
  draft(label: string, description: string): Promise<Draft>;
  saveTopics(body: SaveTopics): Promise<{ followed: number; topics: Topic[] }>;
};

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/profile${path}`, {
    method,
    credentials: "same-origin",
    ...(body === undefined
      ? {}
      : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
  });
  const data = (await res.json().catch(() => null)) as { error?: string } | null;
  if (!res.ok) throw new ProfileError(res.status, data?.error ?? "failed");
  return data as T;
}

const fetchProfile: ProfileClient = {
  get: () => call("GET", ""),
  saveDescription: (description) => call("PUT", "/description", { description }),
  suggest: () => call("POST", "/suggestions"),
  saveTaste: (text) => call("PUT", "/taste", { text }),
  draft: (label, description) => call("POST", "/topics/draft", { label, description }),
  saveTopics: (body) => call("PUT", "/topics", body),
};

let current = fetchProfile;
export const profileClient = (): ProfileClient => current;
export const setProfileClient = (c: ProfileClient): void => {
  current = c;
};
export const resetProfileClient = (): void => {
  current = fetchProfile;
};
