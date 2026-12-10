/**
 * "This week" map (prototype, preview only): size = mentions, colour = entity type, a line = both appear in the same
 * story. It is NOT a relation graph. Library: Cytoscape.js, as the design suggests for graphs.
 */
import cytoscape, { type Core } from "cytoscape";
import { Maximize, Minus, Plus, X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { strings } from "../../lib/strings.vi.ts";
import { Chip, IconButton } from "../../ui/index.ts";
import { AppLink } from "./app-link.tsx";
import { getEntityLinks } from "./knowledge-client.ts";
import { ENTITY_TYPES, type EntityType } from "./types.ts";
import { type MapEdge, type MapNode, weekMap } from "./week-map-data.ts";
import "./knowledge.css";

const DATA = weekMap();
type Picked = { kind: "node"; node: MapNode } | { kind: "edge"; edge: MapEdge } | null;

const token = (name: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim();

function createMap(container: HTMLElement, onPick: (p: Picked) => void): Core {
  const text = token("--rd-color-text");
  const line = token("--rd-color-border-strong");
  const panel = token("--rd-color-surface-panel");
  const cy = cytoscape({
    container,
    minZoom: 0.3,
    maxZoom: 3,
    elements: [
      ...DATA.nodes.map((n) => ({
        data: { id: String(n.id), name: n.name, type: n.type, size: 16 + n.mentions },
      })),
      ...DATA.edges.map((e, i) => ({
        data: {
          id: `e${i}`,
          index: i,
          source: String(e.a),
          target: String(e.b),
          n: e.stories.length,
        },
      })),
    ],
    style: [
      {
        selector: "node",
        style: {
          width: "data(size)",
          height: "data(size)",
          label: "data(name)",
          color: text,
          "font-size": 11,
          "text-valign": "bottom",
          "text-margin-y": 4,
          "text-outline-color": panel,
          "text-outline-width": 2,
        },
      },
      ...ENTITY_TYPES.map((t) => ({
        selector: `node[type="${t}"]`,
        style: { "background-color": token(`--rd-color-type-${t}`) },
      })),
      { selector: "edge", style: { width: 1.2, "line-color": line, "curve-style": "bezier" } },
      { selector: ".faded", style: { opacity: 0.1 } },
      { selector: "edge.hot", style: { width: 2.5, "line-color": text } },
      { selector: "node.hot", style: { "border-width": 3, "border-color": text } },
    ],
    layout: {
      name: "cose",
      animate: false,
      padding: 24,
      nodeRepulsion: () => 9000,
      idealEdgeLength: () => 70,
    },
  });
  const clear = () => cy.elements().removeClass("faded hot");
  const focus = (keep: cytoscape.CollectionReturnValue) => {
    clear();
    cy.elements().difference(keep).addClass("faded");
  };
  cy.on("tap", "node", (ev) => {
    const el = ev.target as cytoscape.NodeSingular;
    focus(el.closedNeighborhood());
    el.addClass("hot");
    el.connectedEdges().addClass("hot");
    const node = DATA.nodes.find((n) => String(n.id) === el.id());
    if (node) onPick({ kind: "node", node });
  });
  cy.on("tap", "edge", (ev) => {
    const el = ev.target as cytoscape.EdgeSingular;
    focus(el.union(el.connectedNodes()));
    el.addClass("hot");
    const edge = DATA.edges[el.data("index") as number];
    if (edge) onPick({ kind: "edge", edge });
  });
  cy.on("tap", (ev) => {
    if (ev.target !== cy) return;
    clear();
    onPick(null);
  });
  return cy;
}

const nodeName = (id: number) => DATA.nodes.find((n) => n.id === id)?.name ?? "";

function Details({ picked }: { picked: Picked }) {
  const t = strings.knowledge;
  if (!picked) return null;
  if (picked.kind === "edge") {
    return (
      <>
        <b>
          {nodeName(picked.edge.a)} · {nodeName(picked.edge.b)}
        </b>
        <p className="kn-note">{t.map.together(picked.edge.stories.length)}</p>
        <ul>
          {picked.edge.stories.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
      </>
    );
  }
  const n = picked.node;
  const near = DATA.edges
    .filter((e) => e.a === n.id || e.b === n.id)
    .map((e) => nodeName(e.a === n.id ? e.b : e.a));
  return (
    <>
      <b>{n.name}</b>
      <p className="kn-note">
        {t.types[n.type]} · {t.map.mentions(n.mentions)}
      </p>
      <p className="kn-note">{t.map.near(near.length)}</p>
      <ul>
        {near.map((name) => (
          <li key={name}>{name}</li>
        ))}
      </ul>
      <AppLink className="rd-btn" href={getEntityLinks().entity(n)}>
        {t.map.open}
      </AppLink>
    </>
  );
}

export function WeekMap({ tabs }: { tabs?: ReactNode }) {
  const t = strings.knowledge;
  const box = useRef<HTMLDivElement>(null);
  const cy = useRef<Core | null>(null);
  const [picked, setPicked] = useState<Picked>(null);
  const [hidden, setHidden] = useState<readonly EntityType[]>([]);

  useEffect(() => {
    if (!box.current) return;
    const map = createMap(box.current, setPicked);
    cy.current = map;
    return () => {
      cy.current = null;
      map.destroy();
    };
  }, []);

  useEffect(() => {
    cy.current?.nodes().forEach((n) => {
      n.style("display", hidden.includes(n.data("type") as EntityType) ? "none" : "element");
    });
  }, [hidden]);

  const toggle = (x: EntityType) =>
    setHidden((h) => (h.includes(x) ? h.filter((y) => y !== x) : [...h, x]));

  const zoom = (factor: number) => {
    const map = cy.current;
    if (!map) return;
    const centre = { x: map.width() / 2, y: map.height() / 2 };
    map.zoom({ level: map.zoom() * factor, renderedPosition: centre });
  };
  const close = () => {
    cy.current?.elements().removeClass("faded hot");
    setPicked(null);
  };

  return (
    <div className="kn-page kn-map">
      {tabs}
      <div className="kn-filters">
        {ENTITY_TYPES.map((x) => (
          <Chip key={x} pressed={!hidden.includes(x)} onClick={() => toggle(x)}>
            <i className="kn-dot" data-type={x} />
            {t.types[x]}
          </Chip>
        ))}
      </div>
      <div className="kn-stage">
        <div ref={box} className="kn-canvas" role="img" aria-label={t.map.title} />
        <span className="kn-key">{t.map.meaning}</span>
        <div className="kn-zoom">
          <IconButton label={t.map.zoomIn} title={t.map.zoomIn} onClick={() => zoom(1.3)}>
            <Plus aria-hidden />
          </IconButton>
          <IconButton label={t.map.zoomOut} title={t.map.zoomOut} onClick={() => zoom(1 / 1.3)}>
            <Minus aria-hidden />
          </IconButton>
          <IconButton
            label={t.map.fit}
            title={t.map.fit}
            onClick={() => cy.current?.fit(undefined, 24)}
          >
            <Maximize aria-hidden />
          </IconButton>
        </div>
        {picked ? (
          <aside className="kn-card kn-detail">
            <IconButton className="kn-close" label={t.map.close} onClick={close}>
              <X aria-hidden />
            </IconButton>
            <Details picked={picked} />
          </aside>
        ) : null}
      </div>
    </div>
  );
}
