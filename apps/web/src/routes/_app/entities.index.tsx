import { createFileRoute } from "@tanstack/react-router";
import { EntitiesPage } from "../../features/knowledge/entities-page.tsx";
import { validateEntitySearch } from "../../features/knowledge/entity-search.ts";

function EntitiesRoute() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <EntitiesPage
      search={search}
      onSearch={(next) => void navigate({ search: next, replace: true })}
    />
  );
}

export const Route = createFileRoute("/_app/entities/")({
  validateSearch: validateEntitySearch,
  component: EntitiesRoute,
});
