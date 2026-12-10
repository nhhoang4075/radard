import { strings } from "../../lib/strings.vi.ts";
import { Skeleton } from "../../ui/index.ts";

/** Placeholder rows in the shape of a list (name line, meta line), so nothing jumps when the data arrives. */
export function LoadingRows({ rows = 5 }: { rows?: number }) {
  return (
    <div className="kn-loading" role="status" aria-label={strings.knowledge.loading}>
      {["34%", "22%", "28%", "40%", "25%"].slice(0, rows).map((width) => (
        <div key={width} className="kn-skrow">
          <Skeleton width={width} height="14px" />
          <Skeleton width="52%" height="10px" />
        </div>
      ))}
    </div>
  );
}
