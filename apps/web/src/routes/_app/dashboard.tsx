import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense } from "react";
import { validateRangeSearch } from "../../features/dashboard/range-search.ts";
import { DEFAULT_RANGE } from "../../features/dashboard/types.ts";

// The chart library is only downloaded when the dashboard is opened.
const DashboardPage = lazy(() =>
  import("../../features/dashboard/dashboard-page.tsx").then((m) => ({ default: m.DashboardPage })),
);

function DashboardRoute() {
  const { range } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <Suspense fallback={null}>
      <DashboardPage
        range={range ?? DEFAULT_RANGE}
        onRange={(next) => void navigate({ search: { range: next }, replace: true })}
      />
    </Suspense>
  );
}

export const Route = createFileRoute("/_app/dashboard")({
  validateSearch: validateRangeSearch,
  component: DashboardRoute,
});
