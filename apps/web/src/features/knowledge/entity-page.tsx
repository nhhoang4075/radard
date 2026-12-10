import { useQuery } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";
import { HttpError } from "../../lib/api.ts";
import { formatDateTime } from "../../lib/format.ts";
import { queryKeys } from "../../lib/query-keys.ts";
import { strings } from "../../lib/strings.vi.ts";
import { safeUrl } from "../../lib/url.ts";
import { Badge, State } from "../../ui/index.ts";
import { ActivityChart } from "./activity-chart.tsx";
import { AppLink } from "./app-link.tsx";
import { Disclosure } from "./disclosure.tsx";
import { headlineMentions, roleActivity, showsStance, sortTimeline } from "./entity-view.ts";
import { getEntityLinks, getKnowledge } from "./knowledge-client.ts";
import { LoadingRows } from "./loading.tsx";
import type { EntityEvent, Mention } from "./types.ts";
import "./knowledge.css";

/** Role tag as in the mockup; the stance follows in italics, only for community and press. */
function Role({ m }: { m: Pick<Mention, "role" | "stance"> }) {
  const t = strings.knowledge;
  return (
    <>
      <span className="kn-role" data-tag={m.role}>
        {t.roles[m.role]}
      </span>
      {showsStance(m) && m.stance ? <i className="kn-stance">{t.stances[m.stance]}</i> : null}
    </>
  );
}

/** One role badge per distinct (role, stance) pair of an event. */
const rolesOf = (mentions: readonly Mention[]) => [
  ...new Map(mentions.map((m) => [`${m.role}/${showsStance(m) ? m.stance : ""}`, m])).entries(),
];

function MentionRow({ m }: { m: Mention }) {
  const href = safeUrl(m.url);
  return (
    <li>
      <Role m={m} /> {m.quote ? <q>{m.quote}</q> : null}
      <span className="kn-src">
        {" · "}
        {href ? (
          <a href={href} target="_blank" rel="noopener noreferrer" title={m.title}>
            {m.sourceName}
          </a>
        ) : (
          m.sourceName
        )}
      </span>
    </li>
  );
}

function WhoSays({ events }: { events: readonly EntityEvent[] }) {
  const t = strings.knowledge;
  const { first, rest } = headlineMentions(events);
  const rows = (list: readonly Mention[]) => (
    <div className="kn-scroll">
      <ul className="kn-says">
        {list.map((m) => (
          <MentionRow key={m.documentId} m={m} />
        ))}
      </ul>
    </div>
  );
  return (
    <section className="kn-card">
      <h2 className="rd-label">{t.whoSays}</h2>
      {rows(first)}
      {rest.length > 0 ? (
        <Disclosure label={t.moreMentions(rest.length)}>{rows(rest)}</Disclosure>
      ) : null}
    </section>
  );
}

/** `attributes` and `links` are only passed by the preview, to sketch phase B. Layout: design mockup. */
export function EntityPage({
  id,
  attributes,
  links,
}: {
  id: number | null;
  attributes?: ReactNode;
  links?: (name: string) => ReactNode;
}) {
  const t = strings.knowledge;
  const q = useQuery({
    queryKey: queryKeys.entity(id ?? 0),
    queryFn: () => getKnowledge().getEntity(id ?? 0),
    enabled: id !== null,
    retry: false,
  });
  const e = q.data;
  const notFound = id === null || (q.error instanceof HttpError && q.error.status === 404);

  return (
    <div className="kn-page kn-wide">
      <AppLink className="kn-back" href={getEntityLinks().list()}>
        <ArrowLeft aria-hidden />
        {t.title}
      </AppLink>
      {notFound ? <State>{t.notFound}</State> : null}
      {!notFound && q.isPending ? <LoadingRows rows={3} /> : null}
      {!notFound && q.isError ? <State>{t.loadError}</State> : null}
      {e ? (
        <>
          <header className="kn-head">
            <h1>{e.name}</h1>
            <span className="kn-type">
              <i className="kn-dot" data-type={e.type} />
              {t.types[e.type]}
            </span>
            {e.status === "temp" ? <Badge status="off">{t.temp}</Badge> : null}
            <span className="kn-meta">
              {t.firstSeen(formatDateTime(e.firstSeenAt))} ·{" "}
              {t.counts(e.mentionCount, e.sourceCount)}
            </span>
            {e.aliases.length > 0 ? (
              <ul className="kn-aliases" aria-label={t.aliases}>
                {e.aliases.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            ) : null}
          </header>
          <div className="kn-cols">
            <div className="kn-colmain">
              {attributes}
              <section className="kn-card">
                <h2 className="rd-label">{t.timeline}</h2>
                <div className="kn-scroll">
                  <ol className="kn-timeline">
                    {sortTimeline(e.events).map((ev) => (
                      <li key={ev.eventId}>
                        <time dateTime={ev.occurredAt}>{formatDateTime(ev.occurredAt)}</time>{" "}
                        {ev.kind ? <b>{t.kinds[ev.kind]}</b> : null} {ev.title}
                        <span className="kn-roles">
                          {rolesOf(ev.mentions).map(([key, m]) => (
                            <span key={key} className="kn-rolepair">
                              <Role m={m} />
                            </span>
                          ))}
                        </span>
                      </li>
                    ))}
                  </ol>
                </div>
              </section>
              <WhoSays events={e.events} />
            </div>
            <div className="kn-colside">
              <ActivityChart buckets={roleActivity(e.events, e.firstSeenAt)} />
              {links?.(e.name)}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
