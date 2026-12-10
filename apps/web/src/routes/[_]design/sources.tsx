import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense } from "react";

const Preview = import.meta.env.DEV
  ? lazy(() =>
      import("../../_design/sources-preview.tsx").then((m) => ({ default: m.SourcesPreview })),
    )
  : null;

export const Route = createFileRoute("/_design/sources")({
  component: () =>
    Preview ? (
      <Suspense fallback={null}>
        <Preview />
      </Suspense>
    ) : null,
});
