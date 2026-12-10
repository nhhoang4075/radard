/** Knowledge pages preview (fake data), no sign-in needed, dev only: /_design/knowledge. */
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect } from "react";
import { EntityListPage } from "../features/knowledge/entity-list-page.tsx";
import { EntityPage } from "../features/knowledge/entity-page.tsx";
import { validateEntitySearch } from "../features/knowledge/entity-search.ts";
import { entitySegment, parseEntityId } from "../features/knowledge/entity-view.ts";
import { fixtureKnowledge } from "../features/knowledge/fixtures.ts";
import { resetKnowledge, setKnowledge } from "../features/knowledge/knowledge-client.ts";
import { AttributesSketch, LinksSketch } from "../features/knowledge/relations-sketch.tsx";
import { strings } from "../lib/strings.vi.ts";
import { AppShell } from "../shell/app-shell.tsx";

const BASE = "/_design/knowledge";
export const installKnowledgePreview = (): void =>
  setKnowledge(fixtureKnowledge, {
    entity: (e) => `${BASE}?entity=${entitySegment(e)}`,
    list: () => BASE,
  });

export function KnowledgePreview() {
  const search = useSearch({ from: "/_design/knowledge" });
  const navigate = useNavigate();
  // Same install pattern as the chat preview: during render, and again after StrictMode runs the cleanup.
  installKnowledgePreview();
  useEffect(() => {
    installKnowledgePreview();
    return resetKnowledge;
  });
  return (
    <AppShell crumb={strings.nav.items.entities}>
      {search.entity ? (
        <EntityPage
          key={search.entity}
          id={parseEntityId(search.entity)}
          attributes={<AttributesSketch />}
          links={(name) => <LinksSketch name={name} />}
        />
      ) : (
        <EntityListPage
          search={validateEntitySearch(search)}
          onSearch={(next) => void navigate({ to: BASE, search: next, replace: true })}
        />
      )}
    </AppShell>
  );
}
