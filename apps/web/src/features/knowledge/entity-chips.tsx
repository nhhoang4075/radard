import { strings } from "../../lib/strings.vi.ts";
import { AppLink } from "./app-link.tsx";
import { getEntityLinks } from "./knowledge-client.ts";
import type { EntityRef } from "./types.ts";
import "./knowledge.css";

/** Entities of a feed item or event. Renders nothing while the API does not send them. */
export function EntityChips({ entities, max }: { entities: readonly EntityRef[]; max?: number }) {
  if (entities.length === 0) return null;
  const t = strings.knowledge;
  const shown = max === undefined ? entities : entities.slice(0, max);
  const rest = entities.length - shown.length;
  return (
    <ul className="kn-chips">
      {shown.map((e) => (
        <li key={e.id}>
          <AppLink className="kn-chip" href={getEntityLinks().entity(e)} title={t.types[e.type]}>
            {e.name}
          </AppLink>
        </li>
      ))}
      {rest > 0 ? <li className="kn-more">{t.more(rest)}</li> : null}
    </ul>
  );
}

/** `entities` is not in the typed feed API yet (proposed in docs/knowledge-api.md). */
export const entitiesOf = (x: object): EntityRef[] =>
  (x as { entities?: EntityRef[] }).entities ?? [];
