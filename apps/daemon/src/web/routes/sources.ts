/**
 * Sources page API (docs/sources-api.md). Mounted AFTER `sessionMiddleware`; owners only.
 *
 *   GET /api/sources · POST /api/sources · PATCH /api/sources/:id · POST /api/sources/:id/run
 */
import { type Database, sources } from "@radard/db";
import { eq } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { z } from "zod";
import { readSources } from "../../jobs/sources.ts";
import { CONFIG_SCHEMAS, isSourceKind, isValidCron, SOURCE_KINDS } from "../../sources/config.ts";
import { DEFAULT_SOURCES } from "../../sources/index.ts";
import { readJsonBody } from "../lib/body.ts";
import { ownerOnly } from "../middleware/owner-only.ts";
import type { SessionEnv } from "../middleware/session.ts";

/** Queues the real fetch job; `null` when one is already queued or running for the source. */
export type EnqueueFetch = (sourceId: number) => Promise<string | null>;

const name = z.string().trim().min(1).max(120);
const cadence = z.string().trim().max(100).refine(isValidCron, "invalid cron expression");
const createBody = z.strictObject({
  kind: z.enum(SOURCE_KINDS),
  name,
  cadence,
  config: z.unknown().optional(),
  enabled: z.boolean().optional(),
});
const patchBody = z
  .strictObject({ name, cadence, config: z.unknown(), enabled: z.boolean() })
  .partial()
  .refine((b) => Object.keys(b).length > 0, "nothing to change");

const badRequest = (c: Context, error: z.ZodError, prefix: string[] = []) => {
  const issue = error.issues[0];
  const field = [...prefix, ...(issue?.path ?? [])].join(".");
  return c.json(
    { error: "bad_request", ...(field ? { field } : {}), message: issue?.message },
    400,
  );
};

async function body(c: Context) {
  const read = await readJsonBody(c);
  if (read.ok) return { value: read.value, failed: null };
  const error = read.status === 413 ? "too_large" : "bad_request";
  return { value: null, failed: c.json({ error }, read.status) };
}

const isUniqueViolation = (err: unknown) => {
  const cause = (err as { cause?: { errno?: unknown; code?: unknown } } | null)?.cause;
  return cause?.errno === "23505" || cause?.code === "23505";
};

const configSchema = (kind: string) => (isSourceKind(kind) ? CONFIG_SCHEMAS[kind] : null);
const parseId = (raw: string) => (/^[1-9]\d{0,8}$/.test(raw) ? Number(raw) : null);

export function sourcesRoute(deps: {
  db: Database;
  now?: () => Date;
  enqueueFetch?: EnqueueFetch;
}) {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());
  const one = async (id: number) => (await readSources(db, { now: now(), id }))[0];
  const find = async (id: number | null) =>
    id === null ? undefined : (await db.select().from(sources).where(eq(sources.id, id)))[0];

  return new Hono<SessionEnv>()
    .use("*", ownerOnly())
    .get("/", async (c) =>
      c.json({ sources: await readSources(db, { now: now() }), kinds: SOURCE_KINDS }),
    )
    .post("/", async (c) => {
      const { value, failed } = await body(c);
      if (failed) return failed;
      const p = createBody.safeParse(value);
      if (!p.success) return badRequest(c, p.error);
      const config = CONFIG_SCHEMAS[p.data.kind].safeParse(p.data.config ?? {});
      if (!config.success) return badRequest(c, config.error, ["config"]);
      const seed = DEFAULT_SOURCES.find((s) => s.kind === p.data.kind);
      try {
        const [row] = await db
          .insert(sources)
          .values({
            ...p.data,
            config: config.data,
            defaultRole: seed?.defaultRole,
            trustScore: seed?.trustScore,
          })
          .returning({ id: sources.id });
        return c.json(await one(row?.id as number), 201);
      } catch (err) {
        if (isUniqueViolation(err)) return c.json({ error: "name_taken" }, 409);
        throw err;
      }
    })
    .patch("/:id", async (c) => {
      const source = await find(parseId(c.req.param("id")));
      if (!source) return c.json({ error: "not_found" }, 404);
      const { value, failed } = await body(c);
      if (failed) return failed;
      const p = patchBody.safeParse(value);
      if (!p.success) return badRequest(c, p.error);
      const { config: raw, ...changes } = p.data;
      let config: object | undefined;
      if (raw !== undefined) {
        const parsed = configSchema(source.kind)?.safeParse(raw);
        if (!parsed) return c.json({ error: "bad_request", message: "no adapter" }, 400);
        if (!parsed.success) return badRequest(c, parsed.error, ["config"]);
        config = parsed.data;
      }
      try {
        await db
          .update(sources)
          .set({ ...changes, ...(config ? { config } : {}) })
          .where(eq(sources.id, source.id));
      } catch (err) {
        if (isUniqueViolation(err)) return c.json({ error: "name_taken" }, 409);
        throw err;
      }
      return c.json(await one(source.id));
    })
    .post("/:id/run", async (c) => {
      const source = await find(parseId(c.req.param("id")));
      if (!source) return c.json({ error: "not_found" }, 404);
      if (!deps.enqueueFetch) return c.json({ error: "run_unavailable" }, 503);
      if (!isSourceKind(source.kind)) {
        return c.json({ error: "bad_request", message: "no adapter" }, 400);
      }
      const jobId = await deps.enqueueFetch(source.id);
      if (jobId === null) return c.json({ error: "already_running" }, 409);
      return c.json({ jobId }, 202);
    });
}
