import { strings } from "../../lib/strings.vi.ts";
import { Disclosure } from "./disclosure.tsx";
import { ROLE_ORDER, type roleActivity } from "./entity-view.ts";

/** Stacked columns, one per 4 hours. The table below carries the same numbers without colour. */
export function ActivityChart({ buckets }: { buckets: ReturnType<typeof roleActivity> }) {
  const t = strings.knowledge;
  const max = Math.max(...buckets.map((b) => b.total));
  if (max === 0) return null;
  const roles = ROLE_ORDER.filter((r) => buckets.some((b) => b.counts[r] > 0));
  return (
    <section className="kn-card">
      <h2 className="rd-label">{t.activity.title}</h2>
      <ul className="kn-legend">
        {roles.map((r) => (
          <li key={r}>
            <i data-role={r} />
            {t.roles[r]}
          </li>
        ))}
      </ul>
      <div className="kn-bars" aria-hidden="true">
        {buckets.map((b) => (
          <div key={b.from} className="kn-col">
            <div className="kn-plot">
              <span>{b.total || ""}</span>
              <div className="kn-stack" style={{ height: `${(b.total / max) * 100}%` }}>
                {roles.map((r) =>
                  b.counts[r] > 0 ? (
                    <i
                      key={r}
                      data-role={r}
                      style={{ flexGrow: b.counts[r] }}
                      title={t.activity.tip(
                        t.roles[r],
                        b.counts[r],
                        t.activity.range(b.from, b.to),
                      )}
                    />
                  ) : null,
                )}
              </div>
            </div>
            <small>{t.activity.range(b.from, b.to)}</small>
          </div>
        ))}
      </div>
      <p className="kn-axis">{t.activity.axis}</p>
      <Disclosure label={t.activity.table}>
        <table className="kn-data">
          <thead>
            <tr>
              <th />
              {roles.map((r) => (
                <th key={r}>{t.roles[r]}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {buckets.map((b) => (
              <tr key={b.from}>
                <th>{t.activity.range(b.from, b.to)}</th>
                {roles.map((r) => (
                  <td key={r}>{b.counts[r]}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </Disclosure>
    </section>
  );
}
