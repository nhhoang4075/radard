/** Drawing of the week map: quiet colours, labels that never overlap, weak lines only on hover. */
import cytoscape, { type Core, type EdgeSingular, type NodeSingular } from "cytoscape";
import { backbone } from "./map-lines.ts";
import { ENTITY_TYPES, type EntityMap, type MapEdge, type MapNode } from "./types.ts";

export type Picked = { kind: "node"; node: MapNode } | { kind: "edge"; edge: MapEdge } | null;

const token = (name: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim();

type Box = { x1: number; y1: number; x2: number; y2: number };
const hits = (a: Box, b: Box) => a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2;

/** Greedy labelling in screen space: the most mentioned first, a label only where it covers nothing. */
function placeLabels(cy: Core, forced?: cytoscape.NodeCollection) {
  const zoom = cy.zoom();
  const nodes = cy
    .nodes()
    .toArray()
    .map((n) => n as NodeSingular)
    .filter((n) => n.visible());
  const boxes: Box[] = nodes.map((n) => {
    const p = n.renderedPosition();
    const r = n.renderedWidth() / 2;
    return { x1: p.x - r, y1: p.y - r, x2: p.x + r, y2: p.y + r };
  });
  const rank = (n: NodeSingular) => (forced?.has(n) ? 1e6 : 0) + (n.data("mentions") as number);
  cy.batch(() => {
    cy.nodes().removeClass("labelled");
    cy.nodes().style("font-size", 11.5 / zoom);
    for (const n of [...nodes].sort((a, b) => rank(b) - rank(a))) {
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

function elementsOf(data: EntityMap, edges: readonly MapEdge[]) {
  const linked = new Set(edges.flatMap((e) => [e.a, e.b]));
  const nodes = data.nodes.filter((n) => linked.has(n.id));
  const strong = backbone(edges);
  const most = Math.max(1, ...nodes.map((n) => n.mentions));
  return [
    ...nodes.map((n) => ({
      data: {
        id: String(n.id),
        name: n.name,
        type: n.type,
        mentions: n.mentions,
        size: 12 + 30 * Math.sqrt(n.mentions / most),
      },
    })),
    ...edges.map((e, i) => ({
      data: {
        id: `e${i}`,
        index: i,
        source: String(e.a),
        target: String(e.b),
        width: 0.8 + Math.min(3, e.stories.length / 3),
      },
      classes: strong.has(e) ? "" : "weak",
    })),
  ];
}

function styles(): cytoscape.StylesheetJson {
  const text = token("--rd-color-text");
  const panel = token("--rd-color-surface-panel");
  return [
    {
      selector: "node",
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
      style: { "background-color": token(`--rd-color-type-${t}`) },
    })),
    {
      selector: "edge",
      style: {
        width: "data(width)",
        "line-color": token("--rd-color-border-strong"),
        "curve-style": "haystack",
        opacity: 0.55,
      },
    },
    // A line that is not drawn must not take clicks either.
    { selector: "edge.weak", style: { opacity: 0, events: "no" } },
    { selector: "node.faded", style: { opacity: 0.15 } },
    { selector: "edge.faded", style: { opacity: 0.04 } },
    {
      selector: "edge.hot",
      style: { opacity: 0.9, events: "yes", "line-color": token("--rd-color-info") },
    },
    { selector: "node.focus", style: { "border-color": text } },
  ];
}

/** Draws the entities that have at least one line; lone ones are listed outside the canvas. */
export function createMap(
  container: HTMLElement,
  data: EntityMap,
  onPick: (p: Picked) => void,
): Core {
  // A line to an entity outside the node list would make the library throw.
  const known = new Set(data.nodes.map((n) => n.id));
  const edges = data.edges.filter((e) => known.has(e.a) && known.has(e.b));
  const cy = cytoscape({
    container,
    minZoom: 0.2,
    maxZoom: 3,
    elements: elementsOf(data, edges),
    style: styles(),
    layout: { name: "preset" },
  });

  /** Lays out what is shown, using the visible lines only so the weak ones do not pull everything into one knot. */
  const arrange = () => {
    // The layout depends on the view and the old positions: start as on the first draw, or it collapses into a line.
    cy.viewport({ zoom: 1, pan: { x: 0, y: 0 } });
    cy.nodes().positions(() => ({ x: 0, y: 0 }));
    const layout = cy
      .elements(":visible")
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
      });
    layout.one("layoutstop", () => {
      cy.fit(cy.elements(":visible"), 40);
      cy.emit("relabel");
    });
    layout.run();
  };
  arrange();

  let pinned: NodeSingular | EdgeSingular | null = null;
  const focus = (el: NodeSingular | EdgeSingular | null) => {
    cy.elements().removeClass("faded hot focus");
    if (!el) {
      placeLabels(cy);
      return;
    }
    const lines = el.isNode() ? el.connectedEdges() : el;
    const near = el.isNode() ? el.closedNeighborhood().nodes() : el.connectedNodes();
    cy.nodes().difference(near).addClass("faded");
    cy.edges().difference(lines).addClass("faded");
    lines.addClass("hot");
    if (el.isNode()) el.addClass("focus");
    placeLabels(cy, near);
  };
  cy.on("mouseover", "node", (ev) => focus(ev.target as NodeSingular));
  cy.on("mouseout", "node", () => focus(pinned));
  cy.on("tap", (ev) => {
    pinned = ev.target === cy ? null : (ev.target as NodeSingular | EdgeSingular);
    focus(pinned);
    if (!pinned) onPick(null);
    else if (pinned.isNode()) {
      const node = data.nodes.find((n) => String(n.id) === pinned?.id());
      if (node) onPick({ kind: "node", node });
    } else {
      const edge = edges[pinned.data("index") as number];
      if (edge) onPick({ kind: "edge", edge });
    }
  });
  // "unpick": the details card was closed. "relabel": the type filter changed.
  cy.on("unpick", () => {
    pinned = null;
    focus(null);
  });
  cy.on("zoom resize relabel", () => focus(pinned));
  cy.on("arrange", arrange);
  placeLabels(cy);
  return cy;
}
