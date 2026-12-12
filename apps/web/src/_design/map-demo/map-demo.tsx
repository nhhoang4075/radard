/** Two looks for the map, on fake data, for the owner to choose: /_design/map?v=a|b. Dev only. */
import { useNavigate, useSearch } from "@tanstack/react-router";
import type { Core } from "cytoscape";
import { Maximize, Minus, Plus, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { ENTITY_TYPES, type EntityType, type MapNode } from "../../features/knowledge/types.ts";
import { strings } from "../../lib/strings.vi.ts";
import { AppShell } from "../../shell/app-shell.tsx";
import { IconButton, Seg } from "../../ui/index.ts";
import { denseMap } from "./data.ts";
import { createDemoMap, type Variant } from "./graph.ts";
import "../../features/knowledge/knowledge.css";
import "./map-demo.css";

export function MapDemo() {
  const t = strings.knowledge;
  const { v } = useSearch({ from: "/_design/map" });
  const variant: Variant = v ?? "a";
  const navigate = useNavigate();
  const data = useMemo(denseMap, []);
  const box = useRef<HTMLDivElement>(null);
  const cy = useRef<Core | null>(null);
  const [picked, setPicked] = useState<MapNode | null>(null);
  const [hidden, setHidden] = useState<readonly EntityType[]>([]);
  const linked = new Set(data.edges.flatMap((e) => [e.a, e.b]));
  const lone = data.nodes.filter((n) => !linked.has(n.id) && !hidden.includes(n.type));

  useEffect(() => {
    if (!box.current) return;
    setPicked(null);
    const map = createDemoMap(box.current, data, variant, setPicked);
    cy.current = map;
    return () => {
      cy.current = null;
      map.destroy();
    };
  }, [data, variant]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new variant rebuilds the graph, so filter again.
  useEffect(() => {
    cy.current?.nodes(":childless").forEach((n) => {
      n.style("display", hidden.includes(n.data("type") as EntityType) ? "none" : "element");
    });
  }, [hidden, variant]);

  const zoom = (factor: number) => {
    const map = cy.current;
    if (!map) return;
    map.zoom({
      level: map.zoom() * factor,
      renderedPosition: { x: map.width() / 2, y: map.height() / 2 },
    });
  };
  const near = picked
    ? data.edges
        .filter((e) => e.a === picked.id || e.b === picked.id)
        .sort((x, y) => y.stories.length - x.stories.length)
        .slice(0, 8)
        .map((e) => ({
          node: data.nodes.find((n) => n.id === (e.a === picked.id ? e.b : e.a)),
          n: e.stories.length,
        }))
    : [];

  return (
    <AppShell crumb={strings.nav.items.entities}>
      <div className="kn-page md-page">
        <div className="kn-tabs">
          <Seg
            label={t.demo.label}
            value={variant}
            options={[
              { value: "a", label: t.demo.a },
              { value: "b", label: t.demo.b },
            ]}
            onChange={(next) =>
              void navigate({ to: "/_design/map", search: { v: next }, replace: true })
            }
          />
        </div>
        <div className="md-legend">
          {ENTITY_TYPES.map((x) => (
            <button
              key={x}
              type="button"
              aria-pressed={!hidden.includes(x)}
              onClick={() =>
                setHidden((h) => (h.includes(x) ? h.filter((y) => y !== x) : [...h, x]))
              }
            >
              <i data-type={x} />
              {t.types[x]}
            </button>
          ))}
        </div>
        <div className="kn-stage">
          <div ref={box} className="kn-canvas md-canvas" role="img" aria-label={t.map.title} />
          <span className="kn-key">{t.map.meaning}</span>
          <div className="kn-zoom">
            <IconButton label={t.map.zoomIn} onClick={() => zoom(1.3)}>
              <Plus aria-hidden />
            </IconButton>
            <IconButton label={t.map.zoomOut} onClick={() => zoom(1 / 1.3)}>
              <Minus aria-hidden />
            </IconButton>
            <IconButton label={t.map.fit} onClick={() => cy.current?.fit(undefined, 28)}>
              <Maximize aria-hidden />
            </IconButton>
          </div>
          {picked ? (
            <aside className="kn-card kn-detail">
              <IconButton
                quiet
                className="kn-close"
                label={t.map.close}
                onClick={() => setPicked(null)}
              >
                <X aria-hidden />
              </IconButton>
              <b>{picked.name}</b>
              <p className="kn-note">
                {t.types[picked.type]} · {t.map.mentions(picked.mentions)}
              </p>
              <p className="kn-note">{t.demo.near}</p>
              <ul className="md-near">
                {near.map((x) =>
                  x.node ? (
                    <li key={x.node.id}>
                      <span>{x.node.name}</span>
                      <span>{t.demo.stories(x.n)}</span>
                    </li>
                  ) : null,
                )}
              </ul>
            </aside>
          ) : null}
        </div>
        {lone.length > 0 ? (
          <p className="md-lone">
            {t.demo.lone}
            {lone.map((n) => (
              <span key={n.id}>{n.name}</span>
            ))}
          </p>
        ) : null}
      </div>
    </AppShell>
  );
}
