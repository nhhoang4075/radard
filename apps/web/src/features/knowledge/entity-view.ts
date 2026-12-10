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
