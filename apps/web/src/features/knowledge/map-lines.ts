/** Which co-mention lines the map draws at rest. Pure, so it can be tested without a browser. */
import type { MapEdge } from "./types.ts";

/** Lines drawn at rest: the strongest ones of each entity. The others appear on hover. */
const STRONGEST = 3;

export function backbone(edges: readonly MapEdge[]): Set<MapEdge> {
  const perNode = new Map<number, MapEdge[]>();
  for (const e of edges) {
    for (const id of [e.a, e.b]) perNode.set(id, [...(perNode.get(id) ?? []), e]);
  }
  const keep = new Set<MapEdge>();
  for (const list of perNode.values()) {
    const strongest = [...list].sort((x, y) => y.stories.length - x.stories.length);
    for (const e of strongest.slice(0, STRONGEST)) keep.add(e);
  }
  return keep;
}
