/**
 * Strict validation of what the owner may type into a source: config per adapter kind and the cron
 * schedule. The server fetches from these values, so no field takes a URL or a host, and every string
 * that reaches a request is matched against a narrow pattern.
 */
import { CronExpressionParser } from "cron-parser";
import { z } from "zod";

const int = (min: number, max: number) => z.number().int().min(min).max(max);
const common = { vectorJoin: z.boolean().optional() };

// A segment made only of dots would change the path of the API URL.
const REPO = /^(?!\.+\/)[A-Za-z0-9_.-]{1,100}\/(?!\.+$)[A-Za-z0-9_.-]{1,100}$/;
const ARXIV_CATEGORY = /^[a-z]+(-[a-z]+)*(\.[A-Za-z]+(-[A-Za-z]+)*)?$/;

export const CONFIG_SCHEMAS = {
  hn: z.strictObject({
    ...common,
    backfillHours: int(1, 168).optional(),
    tag: z.enum(["story", "show_hn", "ask_hn"]).optional(),
    maxPerRun: int(100, 10_000).optional(),
  }),
  arxiv: z.strictObject({
    ...common,
    categories: z.array(z.string().max(40).regex(ARXIV_CATEGORY)).min(1).max(20),
    lookbackDays: int(1, 30).optional(),
    maxPerRun: int(200, 10_000).optional(),
  }),
  github: z.strictObject({
    ...common,
    repos: z.array(z.string().regex(REPO)).min(1).max(100),
    perRepo: int(1, 100).optional(),
  }),
  github_new_repos: z.strictObject({
    ...common,
    createdDays: int(1, 90).optional(),
    minStars: int(1, 1_000_000).optional(),
    maxRepos: int(1, 1000).optional(),
  }),
  github_trending: z.strictObject(common),
};

export type SourceKind = keyof typeof CONFIG_SCHEMAS;
export const SOURCE_KINDS = Object.keys(CONFIG_SCHEMAS) as SourceKind[];

export const isSourceKind = (kind: string): kind is SourceKind =>
  Object.hasOwn(CONFIG_SCHEMAS, kind);

/** The stored config reduced to the known fields, so nothing else kept in the column leaves the server. */
export function publicConfig(kind: string, config: unknown): Record<string, unknown> | null {
  if (!isSourceKind(kind)) return null;
  const stored = (config ?? {}) as Record<string, unknown>;
  const known = Object.keys(CONFIG_SCHEMAS[kind].shape).filter((k) => Object.hasOwn(stored, k));
  return Object.fromEntries(known.map((k) => [k, stored[k]]));
}

/** Exactly 5 fields (minute resolution) that the scheduler's cron parser accepts and that can fire. */
export function isValidCron(expression: string): boolean {
  const fields = expression.split(" ");
  if (fields.length !== 5 || !fields.every((f) => /^[0-9A-Za-z*,/-]+$/.test(f))) return false;
  try {
    CronExpressionParser.parse(expression, { tz: "UTC", strict: false }).next();
    return true;
  } catch {
    return false;
  }
}
