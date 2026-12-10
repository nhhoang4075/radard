import type { EntitySearch } from "./entity-list-page.tsx";
import { ENTITY_TYPES, type EntityType } from "./types.ts";

/** The list filters live in the URL: ?q=&type= */
export function validateEntitySearch(s: Record<string, unknown>): EntitySearch {
  const q = typeof s.q === "string" ? s.q.slice(0, 100) : "";
  const type = ENTITY_TYPES.includes(s.type as EntityType) ? (s.type as EntityType) : null;
  return { ...(q ? { q } : {}), ...(type ? { type } : {}) };
}
