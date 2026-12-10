/** `/api/profile` (contract: docs/profile-api.md). Topic keys: `l:<id>` library, `c:<id>` own topic. */
export type Topic = { key: string; label: string; chosen: boolean };

export type Profile = {
  description: string | null;
  /** The English version radard actually uses. */
  promptContext: string;
  topics: Topic[];
  channels: { channel: string; connected: boolean; enabled: boolean }[];
  digest: { hourVn: number; maxItems: number };
  /** Present for the project owner only. */
  taste?: Taste;
};

/** The scoring prompt: `text` is editable; `instruction` and the per-item part are fixed in code. */
export type Taste = { text: string; instruction: string; textChars: number; maxChars: number };

export type Tier = "preselect" | "maybe" | "followed";
export type Suggestions = {
  suggestionId: string;
  topics: { key: string; label: string; tier: Tier; checked: boolean }[];
  newTopics: { key: string; label: string; why: string }[];
};

export type Draft = { draftId: string; label: string; description: string; embedText: string };

export type SaveDescription = {
  description: string;
  promptContext: string;
  rewritten: boolean;
  reason?: "limit_reached" | "unavailable";
};

export type SaveTopics = {
  on: string[];
  off: string[];
  suggestionId?: string;
  add?: string[];
  drafts?: string[];
};
