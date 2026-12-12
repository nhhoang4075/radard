/** Drawing of the map demo: quiet colours, labels that never overlap, weak lines only on hover. */
import cytoscape, { type Core, type NodeSingular } from "cytoscape";
import type { EntityMap, MapEdge, MapNode } from "../../features/knowledge/types.ts";
import { ENTITY_TYPES } from "../../features/knowledge/types.ts";
import { strings } from "../../lib/strings.vi.ts";

export type Variant = "a" | "b";
/** Lines drawn at rest: the strongest ones of each entity. The others appear on hover. */
const STRONGEST = 3;

const token = (name: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim();

export function backbone(edges: readonly MapEdge[]): Set<MapEdge> {
  const perNode = new Map<number, MapEdge[]>();
  for (const e of edges) {
    for (const id of [e.a, e.b]) perNode.set(id, [...(perNode.get(id) ?? []), e]);
  }
  const keep = new Set<MapEdge>();
  for (const list of perNode.values()) {
    for (const e of [...list]
      .sort((x, y) => y.stories.length - x.stories.length)
      .slice(0, STRONGEST))
      keep.add(e);
  }
  return keep;
}

/** Label propagation, deterministic: each entity joins the group it shares the most stories with. */
export function groupsOf(data: EntityMap): Map<number, number> {
  const group = new Map(data.nodes.map((n) => [n.id, n.id]));
  const order = [...data.nodes].sort((a, b) => b.mentions - a.mentions || a.id - b.id);
  for (let round = 0; round < 8; round++) {
    for (const n of order) {
      const score = new Map<number, number>();
      for (const e of data.edges) {
        const other = e.a === n.id ? e.b : e.b === n.id ? e.a : null;
        if (other === null) continue;
        const g = group.get(other) as number;
        score.set(g, (score.get(g) ?? 0) + e.stories.length);
      }
      const best = [...score].sort((x, y) => y[1] - x[1] || x[0] - y[0])[0];
      if (best) group.set(n.id, best[0]);
    }
  }
  return group;
}

type Box = { x1: number; y1: number; x2: number; y2: number };
const hits = (a: Box, b: Box) => a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2;

/** Greedy labelling in screen space: the most mentioned first, a label only where it covers nothing. */
function placeLabels(cy: Core, forced?: cytoscape.NodeCollection) {
  const zoom = cy.zoom();
  const nodes = cy.nodes(":childless").filter((n) => n.visible());
  const boxes: Box[] = nodes.map((n) => {
    const node = n as NodeSingular;
    const p = node.renderedPosition();
    const r = node.renderedWidth() / 2;
    return { x1: p.x - r, y1: p.y - r, x2: p.x + r, y2: p.y + r };
  });
  const rank = (n: NodeSingular) => (forced?.has(n) ? 1e6 : 0) + (n.data("mentions") as number);
  const sorted = nodes.toArray().sort((a, b) => rank(b as NodeSingular) - rank(a as NodeSingular));
  cy.batch(() => {
    cy.nodes(":childless").removeClass("labelled");
    cy.nodes().style("font-size", 11.5 / zoom);
    for (const raw of sorted) {
      const n = raw as NodeSingular;
      if (forced && !forced.has(n)) continue;
      const p = n.renderedPosition();
      const w = (n.data("name") as string).length * 6.4;
      const y = p.y + n.renderedHeight() / 2 + 3;
      const box = { x1: p.x - w / 2, y1: y, x2: p.x + w / 2, y2: y + 14 };
      if (boxes.some((b) => hits(box, b))) continue;
      boxes.push(box);
      n.addClass("labelled");
    }
  });
}

export function createDemoMap(
  container: HTMLElement,
  data: EntityMap,
  variant: Variant,
  onPick: (node: MapNode | null) => void,
): Core {
  const linked = new Set(data.edges.flatMap((e) => [e.a, e.b]));
  const nodes = data.nodes.filter((n) => linked.has(n.id));
  const strong = backbone(data.edges);
  const group = groupsOf(data);
  const size = new Map<number, number>();
  for (const n of nodes)
    size.set(group.get(n.id) as number, (size.get(group.get(n.id) as number) ?? 0) + 1);
  const boxed = (id: number) => variant === "b" && (size.get(group.get(id) as number) ?? 0) >= 3;
  const most = Math.max(1, ...nodes.map((n) => n.mentions));
  const parents = [...size].filter(([, n]) => variant === "b" && n >= 3).map(([g]) => g);
  // A group is named after its most mentioned member.
  const nameOf = (g: number) =>
    nodes.filter((n) => group.get(n.id) === g).sort((a, b) => b.mentions - a.mentions)[0]?.name ??
    "";
  const text = token("--rd-color-text");
  const panel = token("--rd-color-surface-panel");
  const line = token("--rd-color-border-strong");

  const cy = cytoscape({
    container,
    minZoom: 0.2,
    maxZoom: 3,
    elements: [
      ...parents.map((g) => ({
        data: { id: `g${g}`, name: strings.knowledge.demo.around(nameOf(g)) },
      })),
      ...nodes.map((n) => ({
        data: {
          id: String(n.id),
          ...(boxed(n.id) ? { parent: `g${group.get(n.id)}` } : {}),
          name: n.name,
          type: n.type,
          mentions: n.mentions,
          size: 12 + 30 * Math.sqrt(n.mentions / most),
        },
      })),
      ...data.edges.map((e, i) => ({
        data: {
          id: `e${i}`,
          source: String(e.a),
          target: String(e.b),
          width: 0.8 + Math.min(3, e.stories.length / 3),
        },
        // In the grouped view a line between two groups only shows on hover.
        classes:
          strong.has(e) && (variant === "a" || group.get(e.a) === group.get(e.b)) ? "" : "weak",
      })),
    ],
    style: [
      {
        selector: "node:childless",
        style: {
          width: "data(size)",
          height: "data(size)",
          "border-width": 2,
          "border-color": panel,
          color: text,
          "text-valign": "bottom",
          "text-margin-y": 3,
          "text-outline-color": panel,
          "text-outline-width": 2,
        },
      },
      { selector: "node.labelled", style: { label: "data(name)" } },
      ...ENTITY_TYPES.map((t) => ({
        selector: `node[type="${t}"]`,
        style: { "background-color": token(`--rd-color-map-${t}`) },
      })),
      {
        selector: "node:parent",
        style: {
          shape: "round-rectangle",
          "background-color": token("--rd-color-surface-sunken"),
          "border-width": 0,
          padding: "18px",
          label: "data(name)",
          color: token("--rd-color-text-subtle"),
          "text-valign": "top",
          "text-halign": "center",
          "text-margin-y": -2,
        },
      },
      {
        selector: "edge",
        style: {
          width: "data(width)",
          "line-color": line,
          "curve-style": "haystack",
          opacity: 0.55,
        },
      },
      { selector: "edge.weak", style: { opacity: 0 } },
      { selector: "node.faded", style: { opacity: 0.15 } },
      { selector: "edge.faded", style: { opacity: 0.04 } },
      { selector: "edge.hot", style: { opacity: 0.9, "line-color": token("--rd-color-info") } },
      { selector: "node.focus", style: { "border-color": text } },
    ],
    layout: { name: "preset" },
  });

  // Lay out with the visible lines only, so the weak ones do not pull everything into one knot.
  cy.elements()
    .difference(cy.edges(".weak"))
    .layout({
      name: "cose",
      animate: false,
      randomize: true,
      padding: 28,
      nodeRepulsion: () => 12000,
      idealEdgeLength: () => 60,
      gravity: 0.5,
      componentSpacing: 80,
      nodeOverlap: 16,
      nestingFactor: 0.8,
    })
    .run();
  cy.fit(undefined, 40);

  let pinned: NodeSingular | null = null;
  const focus = (n: NodeSingular | null) => {
    cy.elements().removeClass("faded hot focus");
    if (!n) {
      placeLabels(cy);
      return;
    }
    const near = n.closedNeighborhood();
    cy.nodes(":childless").difference(near).addClass("faded");
    cy.edges().difference(n.connectedEdges()).addClass("faded");
    n.connectedEdges().addClass("hot");
    n.addClass("focus");
    placeLabels(cy, near.nodes());
  };
  cy.on("mouseover", "node:childless", (ev) => focus(ev.target as NodeSingular));
  cy.on("mouseout", "node:childless", () => focus(pinned));
  cy.on("tap", (ev) => {
    const el = ev.target === cy ? null : (ev.target as NodeSingular);
    pinned = el?.isNode() && !el.isParent() ? el : null;
    focus(pinned);
    onPick(pinned ? (data.nodes.find((n) => String(n.id) === pinned?.id()) ?? null) : null);
  });
  cy.on("zoom", () => focus(pinned));
  placeLabels(cy);
  return cy;
}
