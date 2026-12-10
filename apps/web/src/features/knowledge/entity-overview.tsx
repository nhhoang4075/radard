/** Numbers above the entity list: totals, the last 7 days, the five rising entities and how fresh the data is. */
import { formatDateTime } from "../../lib/format.ts";
import { strings } from "../../lib/strings.vi.ts";
import { AppLink } from "./app-link.tsx";
import { getEntityLinks } from "./knowledge-client.ts";
import type { EntityOverview } from "./types.ts";

export const count = (n: number): string => n.toLocaleString("vi-VN");

export function Overview({ data }: { data: EntityOverview }) {
  const t = strings.knowledge.overview;
  return (
    <section className="kn-overview" aria-label={t.label}>
      <p>
        <span>{t.totals(count(data.total), count(data.official), count(data.temp))}</span>
        <span>{t.week(count(data.new7d), count(data.mentions7d))}</span>
        <span className="kn-meta">
          {t.fresh(
            count(data.extractedEvents),
            data.lastExtractedAt && formatDateTime(data.lastExtractedAt),
          )}
        </span>
      </p>
      {data.rising.length > 0 ? (
        <div className="kn-rising">
          <span className="rd-label">{t.rising}</span>
          <ul>
            {data.rising.map((e) => (
              <li key={e.id}>
                <AppLink className="kn-rise" href={getEntityLinks().entity(e)}>
                  <span className="kn-name kn-cut">{e.name}</span>
                  <span className="kn-type">
                    <i className="kn-dot" data-type={e.type} />
                    {strings.knowledge.types[e.type]}
                  </span>
                  <span className="kn-meta">
                    {t.change(count(e.mentions7d), count(e.mentionsPrev7d))}
                  </span>
                </AppLink>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
