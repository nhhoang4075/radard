/**
 * Resolution eval (K3, K4): export about 150 name pairs from the registry, let two models label them independently,
 * list disagreements and a random sample of agreements for the owner, then score the resolver on the final labels.
 */
import {
  type EmbeddingProvider,
  type EntityType,
  LABEL_SYSTEM,
  type LlmProvider,
  labelPrompt,
  type NameHit,
  type PairLabel,
  pairScores,
  parseChoice,
  parseLabel,
  parseName,
  RESOLVE_SYSTEM,
  resolveName,
  resolvePrompt,
  shuffled,
} from "@radard/core";
import type { Database } from "@radard/db";
import { sql } from "drizzle-orm";
import { z } from "zod";

export const PAIR_COUNT = 150;
export const AGREEMENT_SAMPLE = 30;

export interface Side {
  name: string;
  org: string | null;
}

export interface Pair {
  id: number;
  type: EntityType;
  a: Side;
  b: Side;
  /** alias: two names of one entity · similar: close names of different entities · random */
  bucket: "alias" | "similar" | "random";
}

export interface LabelledPair extends Pair {
  labelA: PairLabel | null;
  labelB: PairLabel | null;
  /** Filled by the owner; wins over the models. */
  label: PairLabel | null;
}

export interface PairFile {
  modelA: string;
  modelB: string;
  /** Disagreements and a random sample of agreements: the owner fills `label` here. */
  review: LabelledPair[];
  agreed: LabelledPair[];
}

/** Share of each bucket; a short bucket is filled from the others. */
const SHARE = { similar: 0.5, alias: 0.35, random: 0.15 } as const;

/** Bare names of every entity cluster, with the cluster's organisation. */
const NAMES = sql`
  with recursive root(id, root) as (
    select id, id from entities where merged_into is null
    union all
    select e.id, r.root from entities e join root r on e.merged_into = r.id
  ),
  org as (
    select r.root, min(split_part(a.alias, '/', 1)) as org
    from entity_aliases a join root r on r.id = a.entity_id
    where a.alias like '%/%' group by r.root
  ),
  names as (
    select distinct r.root, e.type, a.alias as name, o.org
    from entity_aliases a
    join root r on r.id = a.entity_id
    join entities e on e.id = r.root
    left join org o on o.root = r.root
    where a.alias not like '%/%'
  )`;

async function candidatePairs(db: Database, bucket: Pair["bucket"], max: number) {
  const where = {
    alias: sql`x.root = y.root and x.name < y.name`,
    similar: sql`x.root < y.root and x.name % y.name`,
    random: sql`x.root < y.root`,
  }[bucket];
  const order =
    bucket === "similar" ? sql`similarity(x.name, y.name) desc, random()` : sql`random()`;
  const rows = await db.execute<{
    type: EntityType;
    a: string;
    a_org: string | null;
    b: string;
    b_org: string | null;
  }>(sql`${NAMES}
    select x.type, x.name as a, x.org as a_org, y.name as b, y.org as b_org
    from names x join names y on y.type = x.type and ${where}
    order by ${order}
    limit ${max}`);
  return [...rows].map((r) => ({
    type: r.type,
    a: { name: r.a, org: r.a_org },
    b: { name: r.b, org: r.b_org },
    bucket,
  }));
}

export async function exportPairs(db: Database, count = PAIR_COUNT): Promise<Pair[]> {
  const pools = await Promise.all(
    (["similar", "alias", "random"] as const).map(async (b) => ({
      share: SHARE[b],
      rows: await candidatePairs(db, b, count),
    })),
  );
  const seen = new Set<string>();
  const out: Omit<Pair, "id">[] = [];
  const take = (rows: Omit<Pair, "id">[], max: number) => {
    for (const p of rows) {
      if (max <= 0 || out.length >= count) return;
      const key = [p.type, `${p.a.org}/${p.a.name}`, `${p.b.org}/${p.b.name}`].sort().join("|");
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(p);
      max--;
    }
  };
  for (const p of pools) take(p.rows, Math.round(count * p.share));
  for (const p of pools) take(p.rows, count);
  return out.map((p, i) => ({ id: i + 1, ...p }));
}

async function labelOne(llm: LlmProvider, p: Pair): Promise<PairLabel | null> {
  try {
    return parseLabel(
      await llm.generateText({
        task: "entity_eval",
        system: LABEL_SYSTEM,
        prompt: labelPrompt(p.type, p.a, p.b),
        maxOutputTokens: 100,
        temperature: 0,
        thinking: false,
      }),
    );
  } catch {
    return null;
  }
}

/** Each model labels every pair on its own; a missing answer counts as a disagreement. */
export async function labelPairs(
  pairs: readonly Pair[],
  a: LlmProvider,
  b: LlmProvider,
  random: () => number = Math.random,
): Promise<PairFile> {
  const labelled: LabelledPair[] = [];
  for (let i = 0; i < pairs.length; i += 8) {
    labelled.push(
      ...(await Promise.all(
        pairs.slice(i, i + 8).map(async (p) => {
          const [labelA, labelB] = await Promise.all([labelOne(a, p), labelOne(b, p)]);
          return { ...p, labelA, labelB, label: null };
        }),
      )),
    );
  }
  const agree = (p: LabelledPair) => p.labelA !== null && p.labelA === p.labelB;
  const sample = new Set(shuffled(labelled.filter(agree), random).slice(0, AGREEMENT_SAMPLE));
  return {
    modelA: a.model,
    modelB: b.model,
    review: labelled.filter((p) => !agree(p) || sample.has(p)),
    agreed: labelled.filter((p) => agree(p) && !sample.has(p)),
  };
}

const label = z.enum(["same", "different"]).nullable();
const side = z.object({ name: z.string(), org: z.string().nullable() });
const labelled = z.object({
  id: z.number(),
  type: z.string(),
  a: side,
  b: side,
  bucket: z.string(),
  labelA: label,
  labelB: label,
  label,
});
const pairFile = z.object({
  modelA: z.string(),
  modelB: z.string(),
  review: z.array(labelled),
  agreed: z.array(labelled),
});

export function parsePairFile(text: string): PairFile {
  return pairFile.parse(JSON.parse(text)) as PairFile;
}

/** The owner's label, else the one both models gave; null when still open. */
export function finalLabel(p: LabelledPair): PairLabel | null {
  return p.label ?? (p.labelA === p.labelB ? p.labelA : null);
}

const cosine = (x: readonly number[], y: readonly number[]) => {
  let dot = 0;
  let nx = 0;
  let ny = 0;
  for (let i = 0; i < x.length; i++) {
    dot += (x[i] as number) * (y[i] as number);
    nx += (x[i] as number) ** 2;
    ny += (y[i] as number) ** 2;
  }
  return nx && ny ? dot / Math.sqrt(nx * ny) : 0;
};

/** What the resolver does when `b` arrives and only `a` is registered: the same cascade as the extraction job. */
async function predict(
  db: Database,
  p: Pair,
  llm: LlmProvider | null,
  embedder: EmbeddingProvider | null,
): Promise<{ label: PairLabel; grey: boolean }> {
  const a = parseName(p.a.name, p.type, p.a.org);
  const b = parseName(p.b.name, p.type, p.b.org);
  const [row] = await db.execute<{ s: number }>(sql`select similarity(${a.key}, ${b.key}) as s`);
  const hit: NameHit = {
    entityId: 1,
    rootId: 1,
    key: a.key,
    orgs: a.org ? [a.org] : [],
    similarity: Number(row?.s ?? 0),
  };
  if (embedder) {
    const [x, y] = await embedder.embed(
      [`${p.a.name} (${p.type})`, `${p.b.name} (${p.type})`],
      "entity_embed",
    );
    if (x && y) hit.cosine = cosine(x, y);
  }
  const res = resolveName(b, [hit]);
  if (res.kind !== "ask") return { label: res.kind === "link" ? "same" : "different", grey: false };
  if (!llm) return { label: "different", grey: true };
  const reply = await llm.generateText({
    task: "entity_eval",
    system: RESOLVE_SYSTEM,
    prompt: resolvePrompt({ name: p.b.name, type: p.type, org: b.org, context: p.b.name }, [
      { name: p.a.name, orgs: hit.orgs },
    ]),
    maxOutputTokens: 100,
    temperature: 0,
    thinking: false,
  });
  return { label: parseChoice(reply, 1) === 1 ? "same" : "different", grey: true };
}

/** Without a model, grey-zone pairs count as "different" (what the job does without a key). */
export async function scoreResolver(
  db: Database,
  file: PairFile,
  llm: LlmProvider | null,
  embedder: EmbeddingProvider | null,
) {
  const all = [...file.review, ...file.agreed];
  const rows: { truth: PairLabel; predicted: PairLabel; pair: LabelledPair }[] = [];
  let grey = 0;
  for (const pair of all) {
    const truth = finalLabel(pair);
    if (!truth) continue;
    const p = await predict(db, pair, llm, embedder);
    if (p.grey) grey++;
    rows.push({ truth, predicted: p.label, pair });
  }
  return {
    ...pairScores(rows),
    scored: rows.length,
    unresolved: all.length - rows.length,
    grey,
    errors: rows.filter((r) => r.truth !== r.predicted),
  };
}
