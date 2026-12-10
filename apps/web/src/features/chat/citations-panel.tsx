import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ExternalLink, PanelRightClose } from "lucide-react";
import { getFeedClient } from "../../lib/feed-client.ts";
import { formatDateTime } from "../../lib/format.ts";
import { queryKeys } from "../../lib/query-keys.ts";
import { strings } from "../../lib/strings.vi.ts";
import { hostOf, safeUrl } from "../../lib/url.ts";
import { IconButton, Skeleton, State } from "../../ui/index.ts";
import type { Citation } from "./types.ts";

/** What a result or a citation already knows about an event. */
export type EventBrief = { title: string; text?: string; meta: string; url: string };

/**
 * `GET /api/events/:id` only answers for events of the user's own feed; search and chat also reach others, so those
 * show what the list already knows instead of an error.
 */
function Brief({ brief }: { brief: EventBrief }) {
  const href = safeUrl(brief.url);
  return (
    <>
      <h2>{brief.title}</h2>
      <p className="ch-ev-sum">{brief.meta}</p>
      {brief.text ? <p>{brief.text}</p> : null}
      {href ? (
        <a href={href} target="_blank" rel="noopener noreferrer">
          {strings.chat.citations.openOriginal}
        </a>
      ) : null}
    </>
  );
}

export function EventView({
  eventId,
  onBack,
  brief,
}: {
  eventId: number;
  onBack?: () => void;
  brief?: EventBrief;
}) {
  const t = strings.chat;
  const q = useQuery({
    queryKey: queryKeys.event(eventId),
    queryFn: () => getFeedClient().getEvent(eventId),
    retry: false,
  });
  const d = q.data;
  return (
    <div className="ch-ev">
      {onBack ? (
        <button type="button" className="ch-back" onClick={onBack}>
          <ArrowLeft aria-hidden />
          {t.citations.back}
        </button>
      ) : null}
      {q.isPending ? (
        <>
          <Skeleton width="80%" style={{ marginBottom: 10 }} />
          <Skeleton width="95%" style={{ marginBottom: 8 }} />
          <Skeleton width="60%" />
        </>
      ) : null}
      {q.isError ? brief ? <Brief brief={brief} /> : <State>{t.event.loadError}</State> : null}
      {d ? (
        <>
          <h2>{d.title}</h2>
          {d.summary ? <p className="ch-ev-sum">{d.summary}</p> : null}
          <span className="rd-label">{t.event.docs(d.docs.length)}</span>
          <ul className="ch-docs">
            {d.docs.map((a, i) => {
              const href = safeUrl(a.url);
              return (
                // biome-ignore lint/suspicious/noArrayIndexKey: two documents of one event can share a URL; the list is static per event
                <li key={`${a.url}#${i}`}>
                  <span>{hostOf(a.url) ?? a.sourceName}</span>
                  {href ? (
                    <a href={href} target="_blank" rel="noopener noreferrer">
                      {a.title}
                    </a>
                  ) : (
                    a.title
                  )}
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
    </div>
  );
}

function briefOf(citations: readonly Citation[], eventId: number): EventBrief | undefined {
  const c = citations.find((x) => x.eventId === eventId);
  return c && { title: c.title, meta: `${c.source} · ${formatDateTime(c.date)}`, url: c.url };
}

/** Right column: citations of the newest answer; clicking `[E123]` (or a citation) shows that event instead. */
export function CitationsPanel({
  citations,
  eventId,
  onOpen,
  onBack,
  onClose,
  hidden,
}: {
  citations: Citation[];
  eventId: number | null;
  onOpen: (eventId: number) => void;
  onBack: () => void;
  onClose: () => void;
  hidden: boolean;
}) {
  const t = strings.chat.citations;
  return (
    <section className="ch-panel" aria-label={t.title} data-hidden={hidden ? "" : undefined}>
      <header>
        <span className="rd-label">{t.title}</span>
        <span className="ch-panel-close">
          <IconButton quiet label={t.close} onClick={onClose}>
            <PanelRightClose aria-hidden />
          </IconButton>
        </span>
      </header>
      {eventId !== null ? (
        <EventView eventId={eventId} onBack={onBack} brief={briefOf(citations, eventId)} />
      ) : (
        <ul className="ch-cites">
          {citations.map((c) => {
            const href = safeUrl(c.url);
            return (
              <li key={c.eventId} className="ch-cite-card">
                <button type="button" className="ch-cite-item" onClick={() => onOpen(c.eventId)}>
                  <span className="ch-cite-id">E{c.eventId}</span>
                  <span className="ch-cite-meta">
                    {c.source} · {formatDateTime(c.date)}
                  </span>
                  <span className="ch-cite-title">{c.title}</span>
                </button>
                <div className="ch-cite-foot">
                  <span>{t.sources(c.nSources)}</span>
                  {href ? (
                    <a href={href} target="_blank" rel="noopener noreferrer">
                      {t.openOriginal}
                      <ExternalLink aria-hidden />
                    </a>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
