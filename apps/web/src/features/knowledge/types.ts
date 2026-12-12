/**
 * Knowledge model types, phase A (docs/mo-hinh-tri-thuc.html), as proposed in docs/knowledge-api.md.
 * TODO(knowledge-api): the backend does not exist yet; take these from the typed API client once it does.
 */
export const ENTITY_TYPES = [
  "organization",
  "person",
  "model",
  "product",
  "library",
  "technique",
  "dataset",
  "benchmark",
] as const;
export type EntityType = (typeof ENTITY_TYPES)[number];

export type MentionRole = "official" | "technical" | "press" | "community" | "aggregator";
export type Stance = "supportive" | "neutral" | "skeptical";
export type EventKind =
  | "release"
  | "update"
  | "deprecation"
  | "paper"
  | "benchmark_result"
  | "funding"
  | "acquisition"
  | "partnership"
  | "incident"
  | "people_move";

/** What a chip needs. */
export type EntityRef = { id: number; type: EntityType; name: string };

export type EntitySummary = EntityRef & {
  /** `temp` until an official/technical source or two sources mention it (design section 6). */
  status: "temp" | "official";
  firstSeenAt: string;
  mentionCount: number;
  sourceCount: number;
};

export type Mention = {
  documentId: number;
  role: MentionRole;
  /** Only stored for community and press mentions. */
  stance: Stance | null;
  sourceName: string;
  title: string;
  url: string;
  /** Short excerpt about this entity. */
  quote: string | null;
  publishedAt: string;
};

export type EntityEvent = {
  eventId: number;
  title: string;
  kind: EventKind | null;
  occurredAt: string;
  mentions: Mention[];
};

export type EntityDetail = EntitySummary & { aliases: string[]; events: EntityEvent[] };

/** GET /api/entities/summary. A type with no entity is absent from `byType`. */
export type EntityOverview = {
  total: number;
  official: number;
  temp: number;
  byType: Partial<Record<EntityType, number>>;
  mentions: number;
  mentions7d: number;
  new7d: number;
  rising: (EntityRef & { mentions7d: number; mentionsPrev7d: number })[];
  /** First mentioned in the last 7 days, most mentioned first. */
  newest: (EntityRef & { mentions7d: number })[];
  /** Mentions per Vietnam day for the last 28 days, oldest first. */
  daily: { date: string; mentions: number }[];
  extractedEvents: number;
  lastExtractedAt: string | null;
};

export type EntityPage = { items: EntitySummary[]; nextCursor: string | null };

/** GET /api/entities/map: the last 7 days. An edge means "mentioned in the same event", not a typed relation. */
export type MapNode = { id: number; name: string; type: EntityType; mentions: number };
export type MapEdge = { a: number; b: number; stories: string[] };
export type EntityMap = { nodes: MapNode[]; edges: MapEdge[] };
