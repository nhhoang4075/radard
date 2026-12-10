import { useQuery } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";
import { HttpError } from "../../lib/api.ts";
import { formatDateTime } from "../../lib/format.ts";
import { queryKeys } from "../../lib/query-keys.ts";
import { strings } from "../../lib/strings.vi.ts";
import { safeUrl } from "../../lib/url.ts";
import { Badge, Skeleton, State } from "../../ui/index.ts";
import { AppLink } from "./app-link.tsx";
import { mentionsByRole, showsStance, sortTimeline } from "./entity-view.ts";
import { getEntityLinks, getKnowledge } from "./knowledge-client.ts";
import type { Mention } from "./types.ts";
import "./knowledge.css";

function Role({ m }: { m: Pick<Mention, "role" | "stance"> }) {
  const t = strings.knowledge;
  return (
    <span className="kn-role">
      {t.roles[m.role]}
      {showsStance(m) && m.stance ? <i data-stance={m.stance}>{t.stances[m.stance]}</i> : null}
    </span>
  );
}

/** One role badge per distinct (role, stance) pair of an event. */
const rolesOf = (mentions: readonly Mention[]) => [
  ...new Map(mentions.map((m) => [`${m.role}/${showsStance(m) ? m.stance : ""}`, m])).entries(),
];

/** `extra` is only used by the preview to sketch phase B. */
export function EntityPage({ id, extra }: { id: number | null; extra?: ReactNode }) {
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
    <div className="kn-page">
      <AppLink className="kn-back" href={getEntityLinks().list()}>
        <ArrowLeft aria-hidden />
        {t.title}
      </AppLink>
      {notFound ? <State>{t.notFound}</State> : null}
      {!notFound && q.isPending ? <Skeleton width="60%" /> : null}
      {!notFound && q.isError ? <State>{t.loadError}</State> : null}
      {e ? (
        <>
          <header className="kn-head">
            <h1>{e.name}</h1>
            <span className="kn-pill">{t.types[e.type]}</span>
            {e.status === "temp" ? <Badge status="off">{t.temp}</Badge> : null}
            <p>
              {t.firstSeen(formatDateTime(e.firstSeenAt))} ·{" "}
              {t.counts(e.mentionCount, e.sourceCount)}
            </p>
            {e.aliases.length > 0 ? (
              <p>
                {t.aliases}: {e.aliases.join(", ")}
              </p>
            ) : null}
          </header>
          <section>
            <h2 className="rd-label">{t.timeline}</h2>
            <ol className="kn-timeline">
              {sortTimeline(e.events).map((ev) => (
                <li key={ev.eventId}>
                  <time dateTime={ev.occurredAt}>{formatDateTime(ev.occurredAt)}</time>
                  <div>
                    <span className="kn-ev-title">
                      {ev.kind ? <span className="kn-kind">{t.kinds[ev.kind]}</span> : null}
                      {ev.title}
                    </span>
                    <span className="kn-roles">
                      {rolesOf(ev.mentions).map(([key, m]) => (
                        <Role key={key} m={m} />
                      ))}
                    </span>
                  </div>
                </li>
              ))}
            </ol>
          </section>
          <section>
            <h2 className="rd-label">{t.whoSays}</h2>
            {mentionsByRole(e.events).map((g) => (
              <div key={g.role} className="kn-group">
                <h3>{t.roles[g.role]}</h3>
                <ul>
                  {g.mentions.map((m) => {
                    const href = safeUrl(m.url);
                    return (
                      <li key={m.documentId}>
                        {showsStance(m) && m.stance ? (
                          <span className="kn-role">
                            <i data-stance={m.stance}>{t.stances[m.stance]}</i>
                          </span>
                        ) : null}
                        {m.quote ? <q>{m.quote}</q> : null}
                        <span className="kn-src">
                          {m.sourceName} ·{" "}
                          {href ? (
                            <a href={href} target="_blank" rel="noopener noreferrer">
                              {m.title}
                            </a>
                          ) : (
                            m.title
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </section>
          {extra}
        </>
      ) : null}
    </div>
  );
}
