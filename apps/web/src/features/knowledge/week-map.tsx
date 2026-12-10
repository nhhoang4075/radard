/**
 * Map of the last 7 days: size = mentions, colour = entity type, a line = both mentioned in the same event. It is
 * NOT a relation graph. Library: Cytoscape.js, as the design suggests for graphs.
 */
import { useQuery } from "@tanstack/react-query";
import cytoscape, { type Core } from "cytoscape";
import { Maximize, Minus, Plus, X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { queryKeys } from "../../lib/query-keys.ts";
import { strings } from "../../lib/strings.vi.ts";
import { Button, Chip, IconButton, State } from "../../ui/index.ts";
import { AppLink } from "./app-link.tsx";
import { getEntityLinks, getKnowledge } from "./knowledge-client.ts";
import {
  ENTITY_TYPES,
  type EntityMap,
  type EntityType,
  type MapEdge,
  type MapNode,
} from "./types.ts";
import "./knowledge.css";

/** The API returns at most this many titles per line, so reaching it means "at least". */
const MAX_STORIES = 20;
type Picked = { kind: "node"; node: MapNode } | { kind: "edge"; edge: MapEdge } | null;

const token = (name: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim();

function createMap(container: HTMLElement, data: EntityMap, onPick: (p: Picked) => void): Core {
  // A line to an entity outside the node list would make the library throw.
  const known = new Set(data.nodes.map((n) => n.id));
  const edges = data.edges.filter((e) => known.has(e.a) && known.has(e.b));
  const most = Math.max(1, ...data.nodes.map((n) => n.mentions));
  const text = token("--rd-color-text");
  const line = token("--rd-color-border-strong");
  const panel = token("--rd-color-surface-panel");
  const cy = cytoscape({
    container,
    minZoom: 0.3,
    maxZoom: 3,
    elements: [
      ...data.nodes.map((n) => ({
        data: {
          id: String(n.id),
          name: n.name,
          type: n.type,
          size: 16 + 36 * Math.sqrt(n.mentions / most),
        },
      })),
      ...edges.map((e, i) => ({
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
    const node = data.nodes.find((n) => String(n.id) === el.id());
    if (node) onPick({ kind: "node", node });
  });
  cy.on("tap", "edge", (ev) => {
    const el = ev.target as cytoscape.EdgeSingular;
    focus(el.union(el.connectedNodes()));
    el.addClass("hot");
    const edge = edges[el.data("index") as number];
    if (edge) onPick({ kind: "edge", edge });
  });
  cy.on("tap", (ev) => {
    if (ev.target !== cy) return;
    clear();
    onPick(null);
  });
  return cy;
}

function Details({ picked, data }: { picked: NonNullable<Picked>; data: EntityMap }) {
  const t = strings.knowledge;
  const nodeName = (id: number) => data.nodes.find((n) => n.id === id)?.name ?? "";
  if (picked.kind === "edge") {
    return (
      <>
        <b>
          {nodeName(picked.edge.a)} · {nodeName(picked.edge.b)}
        </b>
        <p className="kn-note">
          {t.map.together(picked.edge.stories.length, picked.edge.stories.length >= MAX_STORIES)}
        </p>
        <ul>
          {[...new Set(picked.edge.stories)].map((story) => (
            <li key={story}>{story}</li>
          ))}
        </ul>
      </>
    );
  }
  const n = picked.node;
  const near = data.edges
    .filter((e) => e.a === n.id || e.b === n.id)
    .map((e) => (e.a === n.id ? e.b : e.a))
    .filter((id) => data.nodes.some((x) => x.id === id));
  return (
    <>
      <b>{n.name}</b>
      <p className="kn-note">
        {t.types[n.type]} · {t.map.mentions(n.mentions)}
      </p>
      {near.length > 0 ? (
        <>
          <p className="kn-note">{t.map.near(near.length)}</p>
          <ul>
            {near.map((id) => (
              <li key={id}>{nodeName(id)}</li>
            ))}
          </ul>
        </>
      ) : null}
      <AppLink className="rd-btn" href={getEntityLinks().entity(n)}>
        {t.map.open}
      </AppLink>
    </>
  );
}

function MapView({ data }: { data: EntityMap }) {
  const t = strings.knowledge;
  const box = useRef<HTMLDivElement>(null);
  const cy = useRef<Core | null>(null);
  const [picked, setPicked] = useState<Picked>(null);
  const [hidden, setHidden] = useState<readonly EntityType[]>([]);

  useEffect(() => {
    if (!box.current) return;
    setPicked(null);
    const map = createMap(box.current, data, setPicked);
    cy.current = map;
    return () => {
      cy.current = null;
      map.destroy();
    };
  }, [data]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new `data` rebuilds the graph, so the filter is applied again.
  useEffect(() => {
    cy.current?.nodes().forEach((n) => {
      n.style("display", hidden.includes(n.data("type") as EntityType) ? "none" : "element");
    });
  }, [hidden, data]);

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
    <>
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
            <IconButton quiet className="kn-close" label={t.map.close} onClick={close}>
              <X aria-hidden />
            </IconButton>
            <Details picked={picked} data={data} />
          </aside>
        ) : null}
      </div>
    </>
  );
}

export function WeekMap({ tabs }: { tabs?: ReactNode }) {
  const t = strings.knowledge;
  const map = useQuery({
    queryKey: queryKeys.entityMap,
    queryFn: () => getKnowledge().getMap(),
    retry: false,
  });
  return (
    <div className="kn-page kn-map">
      {tabs}
      {map.isPending ? <div className="kn-stage kn-canvas-wait">{t.loading}</div> : null}
      {map.isError ? (
        <State>
          {t.map.loadError}
          <div>
            <Button variant="secondary" size="sm" onClick={() => void map.refetch()}>
              {t.map.retry}
            </Button>
          </div>
        </State>
      ) : null}
      {map.isSuccess && map.data.nodes.length === 0 ? <State>{t.map.empty}</State> : null}
      {map.isSuccess && map.data.nodes.length > 0 ? <MapView data={map.data} /> : null}
    </div>
  );
}
