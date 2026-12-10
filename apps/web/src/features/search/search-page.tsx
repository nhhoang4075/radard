/**
 * Search page: the query and filters live in the URL, results list in the middle, the opened event in the right panel
 * (same view as a chat citation). j/k move, o opens the original article.
 */
import { useQuery } from "@tanstack/react-query";
import { PanelRightClose, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { dayLabel, todayVN } from "../../lib/format.ts";
import { queryKeys } from "../../lib/query-keys.ts";
import { strings } from "../../lib/strings.vi.ts";
import { safeUrl } from "../../lib/url.ts";
import { ShellPanel, useShellPanel } from "../../shell/app-shell.tsx";
import { Button, IconButton, Select, Skeleton, State } from "../../ui/index.ts";
import { type EventBrief, EventView } from "../chat/citations-panel.tsx";
import { useFeedKeys } from "../feed/use-feed-keys.ts";
import { type SearchHit, searchHits } from "./search-client.ts";
import { MAX_QUERY, RANGES, type SearchState, SOURCES, searchQuery } from "./search-params.ts";
import "../chat/chat.css";
import "./search.css";

const metaOf = (h: SearchHit): string =>
  [h.source, dayLabel(h.date.slice(0, 10)), strings.search.nSources(h.nSources)]
    .filter(Boolean)
    .join(" · ");

const briefOf = (h: SearchHit): EventBrief => ({
  title: h.title,
  text: h.snippet,
  meta: metaOf(h),
  url: h.url,
});

/** Odd parts of a `*key*` string are key names. */
const boldKeys = (text: string) =>
  text.split("*").map((part, i) => (i % 2 ? <b key={part}>{part}</b> : part));

export function SearchPage({
  search,
  onSearch,
}: {
  search: SearchState;
  onSearch(next: SearchState): void;
}) {
  const t = strings.search;
  const [text, setText] = useState(search.q ?? "");
  const [openId, setOpenId] = useState<number | null>(null);
  const panel = useShellPanel();
  useEffect(() => setText(search.q ?? ""), [search.q]);

  const params = search.q ? searchQuery(search, todayVN()) : "";
  const q = useQuery({
    queryKey: queryKeys.search(params),
    queryFn: () => searchHits(params),
    enabled: params !== "",
    retry: false,
  });
  const hits = q.data ?? [];
  const selected = hits.find((h) => h.eventId === openId) ?? null;

  const open = (hit: SearchHit | null) => {
    setOpenId(hit?.eventId ?? null);
    panel.setOpen(hit !== null);
  };
  const keys = useMemo(() => {
    const move = (d: 1 | -1) => {
      const i = hits.findIndex((h) => h.eventId === openId);
      const next = hits[i < 0 ? 0 : Math.min(hits.length - 1, Math.max(0, i + d))];
      if (!next) return;
      setOpenId(next.eventId);
      document.getElementById(`hit-${next.eventId}`)?.scrollIntoView({ block: "nearest" });
    };
    return {
      next: () => move(1),
      prev: () => move(-1),
      open: () => {
        const href = safeUrl(selected?.url);
        if (href) window.open(href, "_blank", "noopener,noreferrer");
      },
    };
  }, [hits, openId, selected]);
  useFeedKeys(keys);

  const filter = (patch: Partial<SearchState>) => {
    const next = { ...search, ...patch };
    if (!next.range) delete next.range;
    if (!next.source) delete next.source;
    onSearch(next);
  };

  return (
    <div className="sr-page">
      <form
        className="sr-form"
        onSubmit={(e) => {
          e.preventDefault();
          const value = text.trim();
          const { q: _, ...rest } = search;
          onSearch(value ? { ...rest, q: value } : rest);
          if (value === search.q) void q.refetch();
        }}
      >
        <Search aria-hidden />
        <input
          // biome-ignore lint/a11y/noAutofocus: the page exists to type a query; ⌘K lands here.
          autoFocus={!search.q}
          data-search-input
          type="search"
          maxLength={MAX_QUERY}
          aria-label={t.label}
          placeholder={t.placeholder}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") e.currentTarget.blur();
          }}
        />
      </form>
      <div className="sr-filters" role="toolbar" aria-label={t.filters}>
        <Select
          label={t.time}
          value={search.range ?? ""}
          options={[
            { value: "", label: t.anyTime },
            ...RANGES.map((r) => ({ value: r, label: t.ranges[r] })),
          ]}
          onChange={(v) => filter({ range: RANGES.find((r) => r === v) })}
        />
        <Select
          label={t.source}
          value={search.source ?? ""}
          options={[
            { value: "", label: t.anySource },
            ...SOURCES.map((s) => ({ value: s, label: t.sources[s] })),
          ]}
          onChange={(v) => filter({ source: SOURCES.find((s) => s === v) })}
        />
        {q.isSuccess ? <span className="sr-count">{t.count(hits.length)}</span> : null}
      </div>

      {!search.q ? (
        <State title={t.start.title}>
          <span>{boldKeys(t.start.body)}</span>
        </State>
      ) : null}
      {search.q && q.isPending ? (
        <ul className="sr-list" aria-busy="true" aria-label={t.loading}>
          {[0, 1, 2, 3].map((k) => (
            <li key={k} className="sr-skel">
              <Skeleton width="70%" />
              <Skeleton width="95%" />
              <Skeleton width="30%" />
            </li>
          ))}
        </ul>
      ) : null}
      {q.isError ? (
        <State title={t.error}>
          <Button onClick={() => void q.refetch()}>{t.retry}</Button>
        </State>
      ) : null}
      {q.isSuccess && hits.length === 0 ? (
        <State title={t.empty.title}>{t.empty.body}</State>
      ) : null}
      {hits.length > 0 ? (
        <ul className="sr-list">
          {hits.map((h) => (
            <li key={h.eventId} id={`hit-${h.eventId}`}>
              <button
                type="button"
                className="sr-hit"
                aria-current={h.eventId === openId ? "true" : undefined}
                onClick={() => open(h)}
              >
                <span className="sr-title">{h.title}</span>
                {h.snippet ? <span className="sr-snippet">{h.snippet}</span> : null}
                <span className="sr-meta">{metaOf(h)}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <ShellPanel>
        <section className="ch-panel" aria-label={t.detail} data-hidden={selected ? undefined : ""}>
          <header>
            <span className="rd-label">{t.detail}</span>
            <span className="ch-panel-close">
              <IconButton quiet label={strings.shell.close} onClick={() => open(null)}>
                <PanelRightClose aria-hidden />
              </IconButton>
            </span>
          </header>
          {selected ? (
            <EventView
              key={selected.eventId}
              eventId={selected.eventId}
              brief={briefOf(selected)}
            />
          ) : null}
        </section>
      </ShellPanel>
    </div>
  );
}
