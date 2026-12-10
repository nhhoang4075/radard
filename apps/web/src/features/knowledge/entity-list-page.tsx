import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { type ReactNode, useDeferredValue } from "react";
import { formatDateTime } from "../../lib/format.ts";
import { queryKeys } from "../../lib/query-keys.ts";
import { strings } from "../../lib/strings.vi.ts";
import { Badge, Button, Chip, State } from "../../ui/index.ts";
import { AppLink } from "./app-link.tsx";
import { getEntityLinks, getKnowledge } from "./knowledge-client.ts";
import { LoadingRows } from "./loading.tsx";
import { ENTITY_TYPES, type EntityType } from "./types.ts";
import "./knowledge.css";

export type EntitySearch = { q?: string; type?: EntityType; view?: "map" | "overview" };

export function EntityListPage({
  search,
  onSearch,
  tabs,
}: {
  search: EntitySearch;
  onSearch: (next: EntitySearch) => void;
  tabs?: ReactNode;
}) {
  const t = strings.knowledge;
  const q = useDeferredValue(search.q?.trim() ?? "");
  const type = search.type ?? null;
  const list = useInfiniteQuery({
    queryKey: queryKeys.entities(q, type),
    queryFn: ({ pageParam }) => getKnowledge().listEntities({ q, type, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (p) => p.nextCursor,
    // Typing or changing the filter keeps the current rows until the new ones arrive.
    placeholderData: keepPreviousData,
  });
  // Counts on the filter chips only: the list works without them, so a failure shows nothing.
  const overview = useQuery({
    queryKey: queryKeys.entityOverview,
    queryFn: () => getKnowledge().getOverview(),
    retry: false,
  }).data;
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const set = (patch: { q?: string; type?: EntityType | null }) => {
    const nextQ = patch.q ?? search.q;
    const nextType = patch.type === undefined ? search.type : patch.type;
    onSearch({ ...(nextQ ? { q: nextQ } : {}), ...(nextType ? { type: nextType } : {}) });
  };

  return (
    <div className="kn-page">
      {tabs}
      <input
        className="kn-search"
        type="search"
        value={search.q ?? ""}
        placeholder={t.searchPlaceholder}
        aria-label={t.searchPlaceholder}
        onChange={(e) => set({ q: e.target.value })}
      />
      <div className="kn-filters">
        <Chip pressed={type === null} onClick={() => set({ type: null })}>
          {t.allTypes}
          {overview ? (
            <span className="kn-count">{overview.total.toLocaleString("vi-VN")}</span>
          ) : null}
        </Chip>
        {ENTITY_TYPES.map((x) => (
          <Chip key={x} pressed={type === x} onClick={() => set({ type: x })}>
            <i className="kn-dot" data-type={x} />
            {t.types[x]}
            {overview ? (
              <span className="kn-count">{(overview.byType[x] ?? 0).toLocaleString("vi-VN")}</span>
            ) : null}
          </Chip>
        ))}
      </div>
      {list.isPending ? <LoadingRows /> : null}
      {list.isError ? <State>{t.loadError}</State> : null}
      {list.isSuccess && items.length === 0 ? <State>{t.empty}</State> : null}
      <ul className="kn-list">
        {items.map((e) => (
          <li key={e.id}>
            <AppLink href={getEntityLinks().entity(e)}>
              <span className="kn-name">{e.name}</span>
              <span className="kn-type">
                <i className="kn-dot" data-type={e.type} />
                {t.types[e.type]}
              </span>
              {e.status === "temp" ? <Badge status="off">{t.temp}</Badge> : null}
              <span className="kn-meta">
                {t.counts(e.mentionCount, e.sourceCount)} ·{" "}
                {t.firstSeen(formatDateTime(e.firstSeenAt))}
              </span>
            </AppLink>
          </li>
        ))}
      </ul>
      {list.hasNextPage ? (
        <Button
          variant="secondary"
          onClick={() => void list.fetchNextPage()}
          disabled={list.isFetchingNextPage}
        >
          {t.loadMore}
        </Button>
      ) : null}
    </div>
  );
}
