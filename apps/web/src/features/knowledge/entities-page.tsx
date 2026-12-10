/** Entities screen: the list and the map behind two tabs. The map (and its graph library) loads on demand. */
import { lazy, Suspense } from "react";
import { strings } from "../../lib/strings.vi.ts";
import { Seg } from "../../ui/index.ts";
import { EntityListPage, type EntitySearch } from "./entity-list-page.tsx";
import "./knowledge.css";

const Overview = lazy(() => import("./entity-overview.tsx").then((m) => ({ default: m.Overview })));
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
          { value: "overview", label: t.overview.label },
        ]}
        onChange={(v) => onSearch(v === "list" ? {} : { view: v })}
      />
    </div>
  );
  if (search.view === "overview") {
    return (
      <div className="kn-page">
        {tabs}
        <Suspense fallback={null}>
          <Overview />
        </Suspense>
      </div>
    );
  }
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
