import { strings } from "../../lib/strings.vi.ts";
import { bucketLabel } from "./stats-view.ts";
import type { Stats } from "./types.ts";

/** The numbers behind a chart: one row per series, one column per day or week. */
export function DataTable({
  caption,
  buckets,
  rows,
}: {
  caption: string;
  buckets: Stats["buckets"];
  rows: { key: string | number; name: string; counts: number[] }[];
}) {
  return (
    <div className="db-table">
      <table>
        <thead>
          <tr>
            <th scope="col">{caption}</th>
            {buckets.map((b) => (
              <th key={b.start} scope="col">
                {bucketLabel(b.start)}
                {b.partial ? "*" : ""}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <th scope="row">{r.name}</th>
              {buckets.map((b, i) => (
                <td key={b.start}>{r.counts[i] ?? 0}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {buckets.some((b) => b.partial) ? <p>{strings.dashboard.partial}</p> : null}
    </div>
  );
}
