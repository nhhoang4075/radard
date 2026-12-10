/** Screen 6 of the design: four numbers, rising topics and the entity heatmap, with a table view. */
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { HttpError } from "../../lib/api.ts";
import { strings } from "../../lib/strings.vi.ts";
import { Button, Chip, Skeleton, State } from "../../ui/index.ts";
import { EntitiesChart, TopicsChart } from "./charts.tsx";
import { DataTable } from "./data-table.tsx";
import { statsQuery } from "./stats-client.ts";
import { tiles } from "./stats-view.ts";
import { RANGES, type Range, type Stats } from "./types.ts";
import "./dashboard.css";

function Tiles({ stats }: { stats: Stats }) {
  return (
    <dl className="db-tiles">
      {tiles(stats.tiles).map((x) => (
        <div key={x.label}>
          <dt>{x.label}</dt>
          <dd className="db-value">{x.value}</dd>
          <dd className="db-note">{x.note}</dd>
        </div>
      ))}
    </dl>
  );
}

function Charts({ stats, asTable }: { stats: Stats; asTable: boolean }) {
  const t = strings.dashboard;
  const empty = <State>{t.empty}</State>;
  return (
    <div className="db-charts" data-table={asTable ? "" : undefined}>
      <section>
        <h2>{t.topics.title(stats.bucket)}</h2>
        {stats.topics.length === 0 ? (
          empty
        ) : asTable ? (
          <DataTable
            caption={t.topics.column}
            buckets={stats.buckets}
            rows={stats.topics.map((x) => ({ ...x, key: x.slug }))}
          />
        ) : (
          <TopicsChart stats={stats} />
        )}
      </section>
      <section>
        <h2>{t.entities.title(stats.bucket)}</h2>
        {stats.entities.length === 0 ? (
          empty
        ) : asTable ? (
          <DataTable
            caption={t.entities.column}
            buckets={stats.buckets}
            rows={stats.entities.map((x) => ({ ...x, key: x.id }))}
          />
        ) : (
          <EntitiesChart stats={stats} />
        )}
      </section>
    </div>
  );
}

/** Same shape as the loaded page: four tiles and two cards. */
function Loading() {
  return (
    <div role="status" aria-label={strings.dashboard.loading}>
      <div className="db-tiles">
        {["a", "b", "c", "d"].map((k) => (
          <div key={k}>
            <Skeleton width="55%" />
            <Skeleton width="35%" height="26px" />
            <Skeleton width="70%" height="10px" />
          </div>
        ))}
      </div>
      <div className="db-charts">
        <section className="db-wait" />
        <section className="db-wait" />
      </div>
    </div>
  );
}

export function DashboardPage({
  range,
  onRange,
}: {
  range: Range;
  onRange: (next: Range) => void;
}) {
  const t = strings.dashboard;
  const [asTable, setAsTable] = useState(false);
  const q = useQuery({ ...statsQuery(range), placeholderData: keepPreviousData });
  const status = q.error instanceof HttpError ? q.error.status : null;

  if (status === 401 || status === 403) return <State>{t.ownerOnly}</State>;
  return (
    <div className="db-page">
      <div className="db-bar">
        {RANGES.map((r) => (
          <Chip key={r} pressed={r === range} onClick={() => onRange(r)}>
            {t.ranges[r]}
          </Chip>
        ))}
        <Button variant="secondary" size="sm" onClick={() => setAsTable((v) => !v)}>
          {asTable ? t.asChart : t.asTable}
        </Button>
      </div>
      {q.isPending ? <Loading /> : null}
      {q.isError ? (
        <State>
          {t.loadError}
          <div>
            <Button variant="secondary" size="sm" onClick={() => void q.refetch()}>
              {t.retry}
            </Button>
          </div>
        </State>
      ) : null}
      {q.data ? (
        <>
          <Tiles stats={q.data} />
          <Charts stats={q.data} asTable={asTable} />
        </>
      ) : null}
    </div>
  );
}
