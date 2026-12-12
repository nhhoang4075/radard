/**
 * One-off clean-up of entities that share an exact name. The extractor writes the organisation of one product in
 * several ways (anysphere, cursor, spacex), and once two entities shared a name every later mention was "ambiguous",
 * so the registry grew one new entity per mention. Spec: an exact alias match of the same type links at once.
 *
 * Rule per (type, bare name): the root with most mentions leads (one that names an organisation wins a tie, then the
 * lowest id). Every other root merges into it unless both name an organisation and the sets are disjoint: that is
 * the "same name, other organisation" case and stays for the model, the same rule the cascade applies.
 */
import { type EntityType, parseName } from "@radard/core";
import type { Database } from "@radard/db";
import { sql } from "drizzle-orm";
import { mergeEntities } from "./knowledge-registry.ts";

export const DEDUPE_REASON = "trùng tên khớp chính xác, dọn một lần";

export interface RootInfo {
  id: number;
  type: EntityType;
  name: string;
  orgs: string[];
  mentions: number;
}

export interface DedupeGroup {
  type: EntityType;
  key: string;
  leader: RootInfo;
  merge: RootInfo[];
  keep: RootInfo[];
}

const overlaps = (a: readonly string[], b: readonly string[]) => a.some((o) => b.includes(o));

/** Pure: groups roots by type and bare name and decides what merges. Groups with nothing to merge are left out. */
export function planDedupe(roots: readonly RootInfo[]): DedupeGroup[] {
  const groups = new Map<string, RootInfo[]>();
  for (const r of roots) {
    const k = `${r.type}|${parseName(r.name, r.type).key}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const plan: DedupeGroup[] = [];
  for (const [k, list] of groups) {
    if (list.length < 2) continue;
    const [leader, ...rest] = [...list].sort(
      (a, b) =>
        b.mentions - a.mentions ||
        Number(b.orgs.length > 0) - Number(a.orgs.length > 0) ||
        a.id - b.id,
    ) as [RootInfo, ...RootInfo[]];
    const separate = (r: RootInfo) =>
      leader.orgs.length > 0 && r.orgs.length > 0 && !overlaps(leader.orgs, r.orgs);
    const merge = rest.filter((r) => !separate(r));
    if (merge.length === 0) continue;
    plan.push({
      type: leader.type,
      key: k.slice(k.indexOf("|") + 1),
      leader,
      merge,
      keep: rest.filter(separate),
    });
  }
  return plan.sort((a, b) => b.merge.length - a.merge.length || a.leader.id - b.leader.id);
}

/** Every root with the organisations its cluster knows and the mentions it holds. */
export async function loadRoots(db: Database): Promise<RootInfo[]> {
  const rows = await db.execute<{
    id: string;
    type: EntityType;
    name: string;
    orgs: string[] | null;
    mentions: string;
  }>(sql`
    with recursive root(id, root) as (
      select id, id from entities where merged_into is null
      union all
      select e.id, r.root from entities e join root r on e.merged_into = r.id
    )
    select e.id, e.type, e.canonical_name as name,
      (select array_agg(distinct split_part(a.alias, '/', 1))
         from entity_aliases a join root r on r.id = a.entity_id
         where r.root = e.id and a.alias like '%/%') as orgs,
      (select count(*) from mentions m join root r on r.id = m.entity_id where r.root = e.id) as mentions
    from entities e where e.merged_into is null`);
  return [...rows].map((r) => ({
    id: Number(r.id),
    type: r.type,
    name: r.name,
    orgs: r.orgs ?? [],
    mentions: Number(r.mentions),
  }));
}

/** Executes the plan one merge at a time (each is logged and can be undone with `knowledge split`). */
export async function applyDedupe(db: Database, plan: readonly DedupeGroup[]): Promise<number> {
  let merged = 0;
  for (const g of plan) {
    for (const r of g.merge) {
      await mergeEntities(db, r.id, g.leader.id, DEDUPE_REASON, "dedupe");
      merged++;
    }
  }
  return merged;
}
