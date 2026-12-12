/** "Luồng xử lý": the path of one digest as a canvas of layers; a block opens its numbers in the right panel. */
import { useQuery } from "@tanstack/react-query";
import { Maximize, Minus, PanelRightClose, Plus } from "lucide-react";
import { Fragment, useState } from "react";
import { HttpError } from "../../lib/api.ts";
import { queryKeys } from "../../lib/query-keys.ts";
import { strings } from "../../lib/strings.vi.ts";
import { ShellPanel, useShellPanel } from "../../shell/app-shell.tsx";
import { Badge, Button, IconButton, State } from "../../ui/index.ts";
import { DatePicker } from "../feed/date-picker.tsx";
import { getEngine } from "./engine-client.ts";
import {
  engineLayers,
  type Layer,
  llmSections,
  llmTotal,
  num,
  type Section,
  usd,
} from "./engine-view.ts";
import type { EngineData } from "./types.ts";
import { useCanvas } from "./use-canvas.ts";
import "../chat/chat.css";
import "../feed/feed.css";
import "./engine.css";

const t = strings.engine;
const TOTAL = "total";
type Detail = { kind?: string; name: string; where?: string; about?: string; sections: Section[] };

function detailOf(id: string | null, layers: Layer[], d: EngineData): Detail | null {
  if (id === TOTAL) return { name: t.llm.all, about: t.llm.about, sections: llmSections(d.llm) };
  for (const layer of layers) {
    const b = layer.blocks.find((x) => x.id === id);
    if (b)
      return {
        kind: t.kinds[b.kind],
        name: b.name,
        where: layer.name,
        about: b.about,
        sections: b.sections,
      };
  }
  return null;
}

function LayerBox({
  layer,
  picked,
  onPick,
}: {
  layer: Layer;
  picked: string | null;
  onPick(id: string): void;
}) {
  return (
    <section className="en-layer" aria-label={layer.name} data-branch={layer.branch || undefined}>
      <header>
        <b>{layer.name}</b>
        <Badge status={layer.status}>{layer.statusText}</Badge>
        <span className="en-io">{layer.io}</span>
      </header>
      <div className="en-flow">
        {layer.blocks.map((b, j) => (
          <Fragment key={b.id}>
            {j > 0 ? <span className={b.side ? "en-gap" : "en-arrow"} aria-hidden="true" /> : null}
            <button
              type="button"
              className="en-block"
              aria-pressed={picked === b.id}
              data-side={b.side || undefined}
              onClick={() => onPick(b.id)}
            >
              <span className="en-tags">
                <span className="en-kind" data-g={b.kind}>
                  {t.kinds[b.kind]}
                </span>
                {b.model ? (
                  <span className="en-model">{b.grey ? t.modelGrey : t.model}</span>
                ) : null}
                {b.side ? <span className="en-model">{t.parallel}</span> : null}
              </span>
              <span className="en-name">{b.name}</span>
              <small>{b.sub}</small>
            </button>
          </Fragment>
        ))}
      </div>
    </section>
  );
}

/** Feedback on the digest steers the next ranking: these layers are drawn inside one return loop. */
const LOOP = ["rank", "feed", "digest"];

function Canvas({
  layers,
  picked,
  onPick,
}: {
  layers: Layer[];
  picked: string | null;
  onPick(id: string): void;
}) {
  const { box, world, view, fit, zoom } = useCanvas(true);
  // The line under a layer leads to the next one; it is dashed into a side branch.
  const draw = (layer: Layer) => {
    const next = layers[layers.indexOf(layer) + 1];
    return (
      <Fragment key={layer.id}>
        <LayerBox layer={layer} picked={picked} onPick={onPick} />
        {next ? (
          <div className="en-line" data-branch={next.branch || undefined}>
            <span>{next.branch ? t.afterDigest : layer.out}</span>
          </div>
        ) : null}
      </Fragment>
    );
  };
  return (
    <div ref={box} className="en-canvas" role="application" aria-label={t.canvas}>
      <div
        ref={world}
        className="en-world"
        style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})` }}
      >
        {layers.filter((l) => !LOOP.includes(l.id) && !l.branch).map(draw)}
        <div className="en-loop">
          <span className="en-back" aria-hidden="true">
            <span>{t.loop}</span>
          </span>
          {layers.filter((l) => LOOP.includes(l.id)).map(draw)}
        </div>
        {layers.filter((l) => l.branch).map(draw)}
      </div>
      <div className="en-tools">
        <IconButton quiet label={t.zoomOut} onClick={() => zoom(1 / 1.2)}>
          <Minus aria-hidden />
        </IconButton>
        <span>{Math.round(view.z * 100)}%</span>
        <IconButton quiet label={t.zoomIn} onClick={() => zoom(1.2)}>
          <Plus aria-hidden />
        </IconButton>
        <IconButton quiet label={t.fit} onClick={fit}>
          <Maximize aria-hidden />
        </IconButton>
      </div>
    </div>
  );
}

export function EnginePage({
  date,
  onDate,
}: {
  date: string | undefined;
  onDate(d: string): void;
}) {
  const q = useQuery({
    queryKey: queryKeys.engine(date),
    queryFn: () => getEngine(date),
    retry: false,
  });
  const [picked, setPicked] = useState<string | null>(null);
  const panel = useShellPanel();
  const pick = (id: string | null) => {
    setPicked(id);
    panel.setOpen(id !== null);
  };

  if (q.isPending) return <div className="en-page en-wait">{t.loading}</div>;
  if (q.isError) {
    const forbidden = q.error instanceof HttpError && q.error.status === 403;
    return (
      <div className="en-page">
        <State title={forbidden ? t.forbidden : t.error}>
          {forbidden ? null : <Button onClick={() => void q.refetch()}>{t.retry}</Button>}
        </State>
      </div>
    );
  }
  const d = q.data;
  const layers = engineLayers(d);
  const total = llmTotal(d.llm);
  const detail = detailOf(picked, layers, d);

  return (
    <div className="en-page">
      <div className="en-bar">
        <DatePicker dates={d.dates} value={d.date} onChange={onDate} />
        <button
          type="button"
          className="rd-chip"
          aria-pressed={picked === TOTAL}
          onClick={() => pick(TOTAL)}
        >
          {t.llm.total(usd(total.cost), num(total.calls))}
        </button>
      </div>
      <Canvas layers={layers} picked={picked} onPick={pick} />
      <ShellPanel>
        <section
          className="ch-panel en-panel"
          aria-label={t.detail}
          data-hidden={detail ? undefined : ""}
        >
          <header>
            <span className="rd-label">{detail?.kind ?? t.detail}</span>
            <span className="ch-panel-close">
              <IconButton quiet label={strings.shell.close} onClick={() => pick(null)}>
                <PanelRightClose aria-hidden />
              </IconButton>
            </span>
          </header>
          {detail ? (
            <>
              <h2>{detail.name}</h2>
              {detail.where ? <p className="en-where">{detail.where}</p> : null}
              {detail.about ? <p className="en-about">{detail.about}</p> : null}
              {detail.sections.length === 0 ? <p className="en-about">{t.noNumbers}</p> : null}
              {detail.sections.map((s) => (
                <div key={s.title} className="en-section">
                  <span className="rd-label">{s.title}</span>
                  <dl>
                    {s.rows.map(([label, value]) => (
                      <Fragment key={label}>
                        <dt>{label}</dt>
                        <dd>{value}</dd>
                      </Fragment>
                    ))}
                  </dl>
                </div>
              ))}
            </>
          ) : null}
        </section>
      </ShellPanel>
    </div>
  );
}
