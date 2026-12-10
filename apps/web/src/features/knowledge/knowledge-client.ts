/**
 * Knowledge client. The real one calls the routes of docs/knowledge-api.md; the dev
 * preview `/_design/knowledge` swaps in fake data and its own links.
 * TODO(knowledge-api): switch to the typed `api` client once the backend routes are merged.
 */
import { HttpError } from "../../lib/api.ts";
import { entitySegment } from "./entity-view.ts";
import type {
  EntityDetail,
  EntityMap,
  EntityOverview,
  EntityPage,
  EntityRef,
  EntityType,
} from "./types.ts";

export interface KnowledgeClient {
  listEntities(q: {
    q: string;
    type: EntityType | null;
    cursor: string | null;
  }): Promise<EntityPage>;
  getEntity(id: number): Promise<EntityDetail>;
  getMap(): Promise<EntityMap>;
  getOverview(): Promise<EntityOverview>;
}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(path);
  if (!res.ok) throw new HttpError(res.status);
  return (await res.json()) as T;
}

export const fetchKnowledge: KnowledgeClient = {
  listEntities({ q, type, cursor }) {
    const p = new URLSearchParams();
    if (q) p.set("q", q);
    if (type) p.set("type", type);
    if (cursor) p.set("cursor", cursor);
    const query = p.toString();
    return get(`/api/entities${query ? `?${query}` : ""}`);
  },
  getEntity: (id) => get(`/api/entities/${id}`),
  getMap: () => get("/api/entities/map"),
  getOverview: () => get("/api/entities/summary"),
};

type Links = { entity: (e: Pick<EntityRef, "id" | "name">) => string; list: () => string };
const appLinks: Links = {
  entity: (e) => `/entities/${entitySegment(e)}`,
  list: () => "/entities",
};

let client = fetchKnowledge;
let links = appLinks;
export const getKnowledge = (): KnowledgeClient => client;
export const getEntityLinks = (): Links => links;
export function setKnowledge(c: KnowledgeClient, l: Links): void {
  client = c;
  links = l;
}
export function resetKnowledge(): void {
  client = fetchKnowledge;
  links = appLinks;
}
