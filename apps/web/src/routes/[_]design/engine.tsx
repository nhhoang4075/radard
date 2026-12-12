import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense } from "react";

const Preview = import.meta.env.DEV
  ? lazy(() =>
      import("../../_design/engine-preview.tsx").then((m) => ({ default: m.EnginePreview })),
    )
  : null;

export const Route = createFileRoute("/_design/engine")({
  component: () =>
    Preview ? (
      <Suspense fallback={null}>
        <Preview />
      </Suspense>
    ) : null,
});
