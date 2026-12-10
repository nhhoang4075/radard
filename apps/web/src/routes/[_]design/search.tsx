import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense } from "react";

const Preview = import.meta.env.DEV
  ? lazy(() =>
      import("../../_design/search-preview.tsx").then((m) => ({ default: m.SearchPreview })),
    )
  : null;

export const Route = createFileRoute("/_design/search")({
  component: () =>
    Preview ? (
      <Suspense fallback={null}>
        <Preview />
      </Suspense>
    ) : null,
});
