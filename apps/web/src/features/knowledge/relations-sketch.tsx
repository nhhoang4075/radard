import { strings } from "../../lib/strings.vi.ts";
import "./knowledge.css";

/** Phase B sketch (relations and sourced attributes). Preview page only, nothing here is wired to data. */
export function RelationsSketch() {
  const t = strings.knowledge.sketch;
  return (
    <section className="kn-sketch">
      <h2 className="rd-label">{t.title}</h2>
      <p>{t.note}</p>
      <label>
        <input type="checkbox" disabled /> {t.mergeVariants}
      </label>
      <h3>{t.attributes}</h3>
      <dl>
        {t.facts.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <h3>{t.relations}</h3>
      <ul>
        {t.edges.map((r) => (
          <li key={r.type + r.target} data-candidate={r.candidate ? "" : undefined}>
            <code>{r.type}</code> {r.target}
          </li>
        ))}
      </ul>
      <p>{t.candidateNote}</p>
    </section>
  );
}
