/** "Tổng quan" tab: size of the registry, mentions per day, and the entities that are rising or new this week. */
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { formatDateTime } from "../../lib/format.ts";
import { queryKeys } from "../../lib/query-keys.ts";
import { strings } from "../../lib/strings.vi.ts";
import { Button, Skeleton, State } from "../../ui/index.ts";
import { DailyChart } from "../dashboard/charts.tsx";
import { AppLink } from "./app-link.tsx";
import { getEntityLinks, getKnowledge } from "./knowledge-client.ts";
import { ENTITY_TYPES, type EntityOverview, type EntityRef } from "./types.ts";
import "../dashboard/dashboard.css";
import "./knowledge.css";

export const count = (n: number): string => n.toLocaleString("vi-VN");
const t = strings.knowledge.overview;

function Tiles({ data }: { data: EntityOverview }) {
  const tiles = [
    [t.total, data.total, t.split(count(data.official), count(data.temp))],
    [t.official, data.official, t.share(data.total ? data.official / data.total : 0)],
    [t.fresh, data.new7d, t.week],
    [t.mentions, data.mentions7d, t.allTime(count(data.mentions))],
  ] as const;
  return (
    <dl className="db-tiles">
      {tiles.map(([label, value, note]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd className="db-value">{count(value)}</dd>
          <dd className="db-note">{note}</dd>
        </div>
      ))}
    </dl>
  );
}

function ByType({ byType }: { byType: EntityOverview["byType"] }) {
  const max = Math.max(1, ...ENTITY_TYPES.map((x) => byType[x] ?? 0));
  return (
    <ul className="kn-share">
      {ENTITY_TYPES.map((x) => (
        <li key={x}>
          <span>{strings.knowledge.types[x]}</span>
          <span className="kn-share-bar">
            <i data-type={x} style={{ width: `${((byType[x] ?? 0) / max) * 100}%` }} />
          </span>
          <b>{count(byType[x] ?? 0)}</b>
        </li>
      ))}
    </ul>
  );
}

function Ranked<T extends EntityRef>({ items, note }: { items: T[]; note(e: T): ReactNode }) {
  if (items.length === 0) return <p className="kn-meta">{t.none}</p>;
  return (
    <ol className="kn-ranked">
      {items.map((e) => (
        <li key={e.id}>
          <AppLink className="kn-rank" href={getEntityLinks().entity(e)}>
            <i className="kn-dot" data-type={e.type} title={strings.knowledge.types[e.type]} />
            <span className="kn-cut">{e.name}</span>
            <span className="kn-meta">{note(e)}</span>
          </AppLink>
        </li>
      ))}
    </ol>
  );
}

export function Overview() {
  const q = useQuery({
    queryKey: queryKeys.entityOverview,
    queryFn: () => getKnowledge().getOverview(),
    retry: false,
  });
  if (q.isPending) return <Skeleton height="320px" />;
  if (q.isError) {
    return (
      <State>
        {t.loadError}
        <div>
          <Button variant="secondary" size="sm" onClick={() => void q.refetch()}>
            {strings.knowledge.map.retry}
          </Button>
        </div>
      </State>
    );
  }
  const d = q.data;
  return (
    <div className="kn-overview">
      <Tiles data={d} />
      <div className="db-charts">
        <section>
          <h2>{t.daily}</h2>
          <DailyChart points={d.daily} label={t.daily} />
        </section>
        <section>
          <h2>{t.byType}</h2>
          <ByType byType={d.byType} />
        </section>
      </div>
      <div className="db-charts">
        <section>
          <h2>{t.rising}</h2>
          <Ranked
            items={d.rising}
            note={(e) => t.change(count(e.mentions7d), count(e.mentionsPrev7d))}
          />
        </section>
        <section>
          <h2>{t.newest}</h2>
          <Ranked items={d.newest} note={(e) => t.times(count(e.mentions7d))} />
        </section>
      </div>
      <p className="kn-meta">
        {t.freshness(
          count(d.extractedEvents),
          d.lastExtractedAt && formatDateTime(d.lastExtractedAt),
        )}
      </p>
    </div>
  );
}
