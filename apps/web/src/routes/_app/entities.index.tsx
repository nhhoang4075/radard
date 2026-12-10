import { createFileRoute } from "@tanstack/react-router";
import { EntityListPage } from "../../features/knowledge/entity-list-page.tsx";
import { validateEntitySearch } from "../../features/knowledge/entity-search.ts";

function EntitiesRoute() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <EntityListPage
      search={search}
      onSearch={(next) => void navigate({ search: next, replace: true })}
    />
  );
}

export const Route = createFileRoute("/_app/entities/")({
  validateSearch: validateEntitySearch,
  component: EntitiesRoute,
});
