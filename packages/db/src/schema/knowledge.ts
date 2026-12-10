/**
 * Knowledge layer, stage A (docs/mo-hinh-tri-thuc.html, owner-approved K1-K5): entity registry, aliases, merge log
 * and mentions. Shared by all profiles (no profile_id). `entities`, `entity_aliases` and `entity_merges` are the
 * durable registry (ids are stable, changed only by logged merge/split); `mentions` is derived data.
 *
 * `mentions.event_id` has no foreign key to `events` (like `candidate_pool`): `events rebuild` truncates events and
 * assigns new ids; a later extraction moves the mention of (document, entity) to the new event id.
 */
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  check,
  halfvec,
  index,
  integer,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";
import { documents } from "./collected.ts";
import { EMBED_DIMENSIONS } from "./derived.ts";

export const entities = pgTable(
  "entities",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    type: text("type").notNull(),
    canonicalName: text("canonical_name").notNull(),
    /** Redirect after a merge; every read follows it. */
    mergedInto: bigint("merged_into", { mode: "number" }).references(
      (): AnyPgColumn => entities.id,
    ),
    /** Empty when no embedder was configured at creation. */
    embedding: halfvec("embedding", { dimensions: EMBED_DIMENSIONS }),
    embeddingModel: text("embedding_model"),
    status: text("status").notNull().default("temp"),
  },
  (t) => [
    check(
      "entities_type_ck",
      sql`${t.type} in ('organization', 'person', 'model', 'product', 'library', 'technique', 'dataset', 'benchmark')`,
    ),
    check("entities_status_ck", sql`${t.status} in ('temp', 'official')`),
    index("entities_merged_idx").on(t.mergedInto),
    index("entities_embedding_hnsw").using("hnsw", t.embedding.op("halfvec_cosine_ops")),
  ],
);

export const entityAliases = pgTable(
  "entity_aliases",
  {
    entityId: bigint("entity_id", { mode: "number" })
      .notNull()
      .references(() => entities.id, { onDelete: "cascade" }),
    /** Normalised name (`normalizeName`), bare or organisation-qualified (`org/name`). */
    alias: text("alias").notNull(),
    lang: text("lang").notNull().default("en"),
    /** What added it: extract | trigram | llm. */
    source: text("source").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.entityId, t.alias] }),
    index("entity_aliases_alias_idx").on(t.alias),
    index("entity_aliases_alias_trgm").using("gin", t.alias.op("gin_trgm_ops")),
  ],
);

/** Append-only log. A split appends the reverse row (from = former target) with a reason starting with `tách`. */
export const entityMerges = pgTable("entity_merges", {
  fromId: bigint("from_id", { mode: "number" })
    .notNull()
    .references(() => entities.id),
  intoId: bigint("into_id", { mode: "number" })
    .notNull()
    .references(() => entities.id),
  reason: text("reason").notNull(),
  by: text("by").notNull(),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
});

export const mentions = pgTable(
  "mentions",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    documentId: bigint("document_id", { mode: "number" })
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    /** The entity whose alias matched (not its merge target), so a split restores the mention. */
    entityId: bigint("entity_id", { mode: "number" })
      .notNull()
      .references(() => entities.id),
    eventId: bigint("event_id", { mode: "number" }).notNull(),
    role: text("role").notNull(),
    /** Only for community and press mentions. */
    stance: text("stance"),
    /** Short quote from the document. */
    span: text("span").notNull(),
    confidence: real("confidence").notNull(),
  },
  (t) => [
    unique("mentions_doc_entity_uq").on(t.documentId, t.entityId),
    index("mentions_entity_idx").on(t.entityId),
    index("mentions_event_idx").on(t.eventId),
    check(
      "mentions_role_ck",
      sql`${t.role} in ('official', 'technical', 'press', 'community', 'aggregator')`,
    ),
    check(
      "mentions_stance_ck",
      sql`${t.stance} is null or (${t.role} in ('community', 'press') and ${t.stance} in ('supportive', 'neutral', 'skeptical'))`,
    ),
  ],
);

/** One row per extracted event (also when it yielded no mention), so a re-run never pays for it again. */
export const knowledgeExtractions = pgTable("knowledge_extractions", {
  eventId: bigint("event_id", { mode: "number" }).primaryKey(),
  model: text("model").notNull(),
  nMentions: integer("n_mentions").notNull(),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
});
