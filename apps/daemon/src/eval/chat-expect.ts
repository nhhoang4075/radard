/**
 * Expected values of the chatbot eval, computed by SQL on the database under test at run time. Written separately from
 * the chat tools on purpose (the grader must not agree with the code by construction); the match rule is the one the
 * keyword search documents: full-text over document text, document title and event title.
 */
import { addDays, vnDay } from "@radard/core";
import type { Database } from "@radard/db";
import { sql } from "drizzle-orm";
import { withReadOnly } from "../agent/tools.ts";

const TZ = sql.raw("'Asia/Ho_Chi_Minh'");

/** Calendar facts relative to the run's `--now`, as Vietnam-time days. */
export function evalDates(now: Date) {
  const today = vnDay(now);
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  const monday = addDays(today, -((weekday + 6) % 7));
  const monthStart = `${today.slice(0, 7)}-01`;
  const prevMonthEnd = addDays(monthStart, -1);
  return {
    today,
    yesterday: addDays(today, -1),
    monday,
    lastMonday: addDays(monday, -7),
    lastSunday: addDays(monday, -1),
    monthStart,
    prevMonthStart: `${prevMonthEnd.slice(0, 7)}-01`,
    prevMonthEnd,
    ago: (n: number) => addDays(today, -n),
  };
}
export type EvalDates = ReturnType<typeof evalDates>;

export interface EventQuery {
  /** Keyword in `websearch_to_tsquery` syntax; absent: every event. */
  keyword?: string;
  since: string;
  until: string;
  /** `sources.kind` the event must have a document from. */
  sourceKind?: string;
}

function eventWhere(o: EventQuery) {
  const c = [
    sql`(e.first_seen_at at time zone ${TZ})::date >= ${o.since}::date`,
    sql`(e.first_seen_at at time zone ${TZ})::date <= ${o.until}::date`,
  ];
  if (o.keyword) {
    const tq = sql`websearch_to_tsquery('english', ${o.keyword})`;
    c.push(sql`e.id in (
      select id from events where to_tsvector('english', title) @@ ${tq}
      union
      select ed.event_id from event_documents ed
        join documents d on d.id = ed.document_id
        left join doc_text dt on dt.document_id = d.id
        where dt.tsv @@ ${tq} or to_tsvector('english', coalesce(d.title, '')) @@ ${tq})`);
  }
  if (o.sourceKind) {
    c.push(sql`exists (select 1 from event_documents ed2
      join documents d2 on d2.id = ed2.document_id join sources s on s.id = d2.source_id
      where ed2.event_id = e.id and s.kind = ${o.sourceKind})`);
  }
  return sql.join(c, sql` and `);
}

export function expectQueries(db: Database, profileId: number) {
  return {
    async eventIds(o: EventQuery): Promise<number[]> {
      const rows = await withReadOnly(db, (tx) =>
        tx.execute<{ id: string }>(sql`select e.id from events e where ${eventWhere(o)}`),
      );
      return rows.map((r) => Number(r.id));
    },

    /** Event counts per day, week (Monday) or month, clipped to [since, until]; empty buckets are absent. */
    async bucketCounts(o: EventQuery, bucket: "week" | "month"): Promise<number[]> {
      const unit = sql.raw(`'${bucket}'`);
      const rows = await withReadOnly(db, (tx) =>
        tx.execute<{ n: number }>(sql`
          select count(*)::int as n from events e where ${eventWhere(o)}
          group by date_trunc(${unit}, e.first_seen_at at time zone ${TZ})
          order by date_trunc(${unit}, e.first_seen_at at time zone ${TZ})`),
      );
      return rows.map((r) => Number(r.n));
    },

    /** Events shown to the profile in [since, until], with the latest like/dislike/clear of each feed item. */
    async feedEventIds(o: {
      since: string;
      until: string;
      feedback?: "liked" | "disliked" | "none";
    }): Promise<number[]> {
      const state = sql`coalesce((select case f.kind when 'like' then 'liked' when 'dislike' then 'disliked' else 'none' end
        from feedback f
        where f.profile_id = ${profileId} and f.feed_item_id = fi.id and f.kind in ('like', 'dislike', 'clear')
        order by f.created_at desc, f.id desc limit 1), 'none')`;
      const wanted = o.feedback ? sql`and ${state} = ${o.feedback}` : sql``;
      const rows = await withReadOnly(db, (tx) =>
        tx.execute<{ event_id: string }>(sql`
          select distinct fi.event_id from feed_items fi
          join feed_snapshots fs on fs.id = fi.snapshot_id
          where fi.profile_id = ${profileId} and fs.profile_id = ${profileId} and fs.status = 'ready'
            and (fs.period_end at time zone ${TZ})::date between ${o.since}::date and ${o.until}::date
            ${wanted}`),
      );
      return rows.map((r) => Number(r.event_id));
    },
  };
}
export type ExpectQueries = ReturnType<typeof expectQueries>;
