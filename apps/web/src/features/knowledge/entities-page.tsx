/** Entities screen: the list and the map behind two tabs. The map (and its graph library) loads on demand. */
import { lazy, Suspense } from "react";
import { strings } from "../../lib/strings.vi.ts";
import { Seg } from "../../ui/index.ts";
import { EntityListPage, type EntitySearch } from "./entity-list-page.tsx";
import "./knowledge.css";

const WeekMap = lazy(() => import("./week-map.tsx").then((m) => ({ default: m.WeekMap })));

export function EntitiesPage({
  search,
  onSearch,
}: {
  search: EntitySearch;
  onSearch: (next: EntitySearch) => void;
}) {
  const t = strings.knowledge;
  const tabs = (
    <div className="kn-tabs">
      <Seg
        label={t.title}
        value={search.view ?? "list"}
        options={[
          { value: "list", label: t.map.list },
          { value: "map", label: t.map.title },
        ]}
        onChange={(v) => onSearch(v === "map" ? { view: "map" } : {})}
      />
    </div>
  );
  if (search.view !== "map") {
    return <EntityListPage tabs={tabs} search={search} onSearch={onSearch} />;
  }
  return (
    <Suspense
      fallback={
        <div className="kn-page">
          {tabs}
          <div className="kn-stage kn-canvas-wait" />
        </div>
      }
    >
      <WeekMap tabs={tabs} />
    </Suspense>
  );
}
