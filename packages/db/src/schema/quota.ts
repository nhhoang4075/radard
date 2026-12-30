/**
 * Daily per-profile counters for paid or heavy actions (first user: the semantic part of search). One row per
 * (profile, Vietnam day, kind); `kind` is a free label owned by the caller, so a new limit needs no migration.
 * Written only through `takeQuota` (packages/db/src/quota.ts), which is atomic.
 */
import { sql } from "drizzle-orm";
import { check, date, integer, pgTable, primaryKey, text } from "drizzle-orm/pg-core";
import { profile } from "./profile.ts";

export const profileQuota = pgTable(
  "profile_quota",
  {
    profileId: integer("profile_id")
      .notNull()
      .references(() => profile.id, { onDelete: "cascade" }),
    /** Vietnam calendar day (YYYY-MM-DD) the count belongs to. */
    day: date("day", { mode: "string" }).notNull(),
    kind: text("kind").notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.profileId, t.day, t.kind] }),
    check("profile_quota_count_ck", sql`${t.count} >= 0`),
  ],
);
