/**
 * LLM taste score cache (owner decision 10/12/2026): one row per (profile, event, prompt version). The score is the
 * model's 1..5 rating; L = (score − 1) / 4 is derived. A new taste text gives a new `prompt_version`, so old rows stay
 * and the events are scored again. No foreign key to `events` (derived data, ids change on rebuild).
 */
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  doublePrecision,
  integer,
  pgTable,
  real,
  smallint,
  text,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";
import { profile } from "./profile.ts";

export const eventLlmScores = pgTable(
  "event_llm_scores",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    profileId: integer("profile_id")
      .notNull()
      .references(() => profile.id),
    eventId: bigint("event_id", { mode: "number" }).notNull(),
    /** `v4:` + first 12 hex chars of sha256(taste_text trimmed). */
    promptVersion: text("prompt_version").notNull(),
    model: text("model").notNull(),
    score: smallint("score").notNull(),
    /** thich | trung_tinh | khong */
    verdict: text("verdict").notNull(),
    /** The model's "cut" field: an empty item (no concrete idea). */
    empty: boolean("empty").notNull(),
    confidence: real("confidence"),
    reason: text("reason").notNull(),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    costUsd: doublePrecision("cost_usd"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("event_llm_scores_once_uq").on(t.profileId, t.eventId, t.promptVersion),
    check("event_llm_scores_score_ck", sql`${t.score} between 1 and 5`),
    check("event_llm_scores_verdict_ck", sql`${t.verdict} in ('thich', 'trung_tinh', 'khong')`),
  ],
);
