/**
 * Map of the last 7 days: size = mentions, colour = entity type, a line = both mentioned in the same event. It is
 * NOT a relation graph. Library: Cytoscape.js, as the design suggests for graphs.
 */
import { useQuery } from "@tanstack/react-query";
import type { Core } from "cytoscape";
import { Maximize, Minus, Plus, RefreshCw, X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { queryKeys } from "../../lib/query-keys.ts";
import { strings } from "../../lib/strings.vi.ts";
import { Button, IconButton, State } from "../../ui/index.ts";
import { AppLink } from "./app-link.tsx";
import { getEntityLinks, getKnowledge } from "./knowledge-client.ts";
import { createMap, type Picked } from "./map-graph.ts";
import { ENTITY_TYPES, type EntityMap, type EntityType } from "./types.ts";
import "./knowledge.css";

/** The API returns at most this many titles per line, so reaching it means "at least". */
const MAX_STORIES = 20;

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
    cy.current?.emit("relabel");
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
    cy.current?.emit("unpick");
    setPicked(null);
  };

  const linked = new Set(data.edges.flatMap((e) => [e.a, e.b]));
  const lone = data.nodes.filter((n) => !linked.has(n.id) && !hidden.includes(n.type));

  return (
    <>
      <div className="kn-legend">
        {ENTITY_TYPES.map((x) => (
          <button
            key={x}
            type="button"
            aria-pressed={!hidden.includes(x)}
            onClick={() => toggle(x)}
          >
            <i className="kn-dot" data-type={x} />
            {t.types[x]}
          </button>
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
            onClick={() => cy.current?.fit(undefined, 40)}
          >
            <Maximize aria-hidden />
          </IconButton>
          <IconButton
            label={t.map.arrange}
            title={t.map.arrange}
            onClick={() => cy.current?.emit("arrange")}
          >
            <RefreshCw aria-hidden />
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
      {lone.length > 0 ? (
        <div className="kn-lone">
          {t.map.lone}
          {lone.map((n) => (
            <button key={n.id} type="button" onClick={() => setPicked({ kind: "node", node: n })}>
              {n.name}
            </button>
          ))}
        </div>
      ) : null}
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
