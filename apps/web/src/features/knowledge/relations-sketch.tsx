import { strings } from "../../lib/strings.vi.ts";
import "./knowledge.css";

/* Phase B sketch (relations and sourced attributes). Preview page only, nothing here is wired to data. */

function Note() {
  return <p className="kn-note">{strings.knowledge.sketch.note}</p>;
}

export function AttributesSketch() {
  const t = strings.knowledge.sketch;
  return (
    <section className="kn-sketch">
      <h2 className="rd-label">
        {t.title} · {t.attributes}
      </h2>
      <Note />
      <dl>
        {t.facts.map((f) => (
          <div key={f.name}>
            <dt>{f.name}</dt>
            <dd>
              {f.value}
              {f.cites.map((c) => (
                <span key={c} className="kn-cite">
                  {c}
                </span>
              ))}
              {f.conflict ? <span className="kn-conflict">⚠ {f.conflict}</span> : null}
            </dd>
          </div>
        ))}
      </dl>
      <label>
        <input type="checkbox" disabled /> {t.mergeVariants}
      </label>
    </section>
  );
}

const W = 380;
const H = 300;

/** Small one-colour graph around the entity; candidate edges are dashed (design). */
export function LinksSketch({ name }: { name: string }) {
  const t = strings.knowledge.sketch;
  const nodes = t.edges.map((e, i) => {
    const a = (2 * Math.PI * i) / t.edges.length - Math.PI / 2;
    return { ...e, x: W / 2 + 132 * Math.cos(a), y: H / 2 + 116 * Math.sin(a) };
  });
  return (
    <section className="kn-sketch">
      <h2 className="rd-label">
        {t.title} · {t.relations}
      </h2>
      <svg className="kn-graph" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t.relations}>
        {nodes.map((n) => (
          <g key={n.type}>
            <line
              x1={W / 2}
              y1={H / 2}
              x2={n.x}
              y2={n.y}
              data-candidate={n.candidate ? "" : undefined}
            />
            <rect x={n.x - 56} y={n.y - 18} width="112" height="36" rx="10" />
            <text className="kn-edge" x={n.x} y={n.y - 7}>
              {n.type}
            </text>
            <text x={n.x} y={n.y + 7}>
              {n.target}
            </text>
          </g>
        ))}
        <rect className="kn-center" x={W / 2 - 48} y={H / 2 - 16} width="96" height="32" rx="16" />
        <text className="kn-center-label" x={W / 2} y={H / 2}>
          {name}
        </text>
      </svg>
      <p className="kn-note">{t.candidateNote}</p>
    </section>
  );
}
