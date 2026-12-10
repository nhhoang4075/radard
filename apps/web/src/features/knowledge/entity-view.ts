/** Pure helpers of the entity screens. */
import type { EntityEvent, EntityRef, Mention, MentionRole } from "./types.ts";

/** "Nova-7B" -> "nova-7b"; Vietnamese marks are dropped. */
export const slugify = (name: string): string =>
  name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** URL segment of an entity page: "1207-nova-7b" (design mockup: /entities/1207-nova-7b). */
export const entitySegment = (e: Pick<EntityRef, "id" | "name">): string => {
  const slug = slugify(e.name);
  return slug ? `${e.id}-${slug}` : String(e.id);
};

/** The id leads the segment; the slug is cosmetic. */
export const parseEntityId = (segment: string): number | null => {
  const m = /^([1-9]\d{0,14})(?:-[a-z0-9-]*)?$/.exec(segment);
  return m ? Number(m[1]) : null;
};

/** Oldest first, as in the design timeline. */
export const sortTimeline = (events: readonly EntityEvent[]): EntityEvent[] =>
  [...events].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));

/** Source priority of the design: official > technical > press > community; aggregators last. */
export const ROLE_ORDER: readonly MentionRole[] = [
  "official",
  "technical",
  "press",
  "community",
  "aggregator",
];

/** Stance is only meaningful for community and press mentions. */
export const showsStance = (m: Pick<Mention, "role" | "stance">): boolean =>
  m.stance !== null && (m.role === "community" || m.role === "press");

/** "Who says what": every mention grouped by role, newest first inside a group; empty roles are left out. */
export function mentionsByRole(events: readonly EntityEvent[]) {
  const all = events.flatMap((e) => e.mentions);
  return ROLE_ORDER.map((role) => ({
    role,
    mentions: all
      .filter((m) => m.role === role)
      .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)),
  })).filter((g) => g.mentions.length > 0);
}

const HOUR = 3_600_000;
export const BUCKET_HOURS = 4;

/**
 * "Who is talking about it": mentions per role in the first 24 hours after the entity was first seen, in
 * 4-hour buckets (design mockup). Mentions outside that window are not counted.
 */
export function roleActivity(events: readonly EntityEvent[], firstSeenAt: string) {
  const start = Date.parse(firstSeenAt);
  const buckets = Array.from({ length: 24 / BUCKET_HOURS }, (_, i) => ({
    from: i * BUCKET_HOURS,
    to: (i + 1) * BUCKET_HOURS,
    counts: Object.fromEntries(ROLE_ORDER.map((r) => [r, 0])) as Record<MentionRole, number>,
    total: 0,
  }));
  for (const m of events.flatMap((e) => e.mentions)) {
    const b = buckets[Math.floor((Date.parse(m.publishedAt) - start) / HOUR / BUCKET_HOURS)];
    if (!b) continue;
    b.counts[m.role] += 1;
    b.total += 1;
  }
  return buckets;
}

/** Mockup list "who says what": one row per role first (a quoted one if any), then the remaining mentions. */
export function headlineMentions(events: readonly EntityEvent[]) {
  const groups = mentionsByRole(events);
  const first = groups.flatMap((g) => {
    const m = g.mentions.find((x) => x.quote) ?? g.mentions[0];
    return m ? [m] : [];
  });
  const shown = new Set(first);
  return { first, rest: groups.flatMap((g) => g.mentions).filter((m) => !shown.has(m)) };
}
