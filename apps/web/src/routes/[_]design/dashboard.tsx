import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense } from "react";
import { validateRangeSearch } from "../../features/dashboard/range-search.ts";

const Preview = import.meta.env.DEV
  ? lazy(() =>
      import("../../_design/dashboard-preview.tsx").then((m) => ({ default: m.DashboardPreview })),
    )
  : null;

export const Route = createFileRoute("/_design/dashboard")({
  validateSearch: validateRangeSearch,
  component: () =>
    Preview ? (
      <Suspense fallback={null}>
        <Preview />
      </Suspense>
    ) : null,
});
