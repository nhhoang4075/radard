/**
 * Chatbot conversations (docs/chatbot-hoi-dap.html, docs/chatbot-api.md). Everything is scoped by `profile_id`: a thread
 * of profile A is invisible to profile B, and `chat_messages` points (thread_id, profile_id) at `chat_threads` so a
 * message cannot sit in another profile's thread even if code forgets a filter.
 *
 * `chat_messages.cost_usd` is the source of the per-profile daily budget (`llm_calls` has no profile column).
 */
import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  doublePrecision,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { jsonb } from "./json.ts";
import { profile } from "./profile.ts";

export const chatThreads = pgTable(
  "chat_threads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    profileId: integer("profile_id")
      .notNull()
      .references(() => profile.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    /**
     * Soft delete: DELETE hides the thread and wipes its title and message parts, but keeps the cost rows, otherwise
     * deleting a thread would reset the day's budget.
     */
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    // Target of the composite foreign key from chat_messages (profile isolation).
    unique("chat_threads_owner_uq").on(t.id, t.profileId),
    index("chat_threads_profile_idx").on(t.profileId, t.updatedAt),
  ],
);

export const chatMessages = pgTable(
  "chat_messages",
  {
    /** The UIMessage id the client sees. */
    id: text("id").primaryKey(),
    /** Order inside a thread (created_at can tie for the user message and the answer). */
    seq: bigint("seq", { mode: "number" }).notNull().generatedAlwaysAsIdentity(),
    threadId: uuid("thread_id").notNull(),
    profileId: integer("profile_id").notNull(),
    /** user | assistant */
    role: text("role").notNull(),
    /** The UIMessage `parts` array (text, tool-*, data-citations, data-notice). */
    parts: jsonb<unknown[]>("parts").notNull(),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    costUsd: doublePrecision("cost_usd").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "chat_messages_thread_fk",
      columns: [t.threadId, t.profileId],
      foreignColumns: [chatThreads.id, chatThreads.profileId],
    }).onDelete("cascade"),
    index("chat_messages_thread_idx").on(t.threadId, t.seq),
    index("chat_messages_profile_idx").on(t.profileId, t.createdAt),
    check("chat_messages_role_ck", sql`${t.role} in ('user', 'assistant')`),
  ],
);
