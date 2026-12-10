import { createFileRoute } from "@tanstack/react-router";
import { SearchPage } from "../../features/search/search-page.tsx";
import { validateSearchState } from "../../features/search/search-params.ts";

function SearchRoute() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return <SearchPage search={search} onSearch={(next) => void navigate({ search: next })} />;
}

export const Route = createFileRoute("/_app/search")({
  validateSearch: validateSearchState,
  component: SearchRoute,
});
