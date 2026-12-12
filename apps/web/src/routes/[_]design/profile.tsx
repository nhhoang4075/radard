import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense } from "react";

const Preview = import.meta.env.DEV
  ? lazy(() =>
      import("../../_design/profile-preview.tsx").then((m) => ({ default: m.ProfilePreview })),
    )
  : null;

export const Route = createFileRoute("/_design/profile")({
  component: () =>
    Preview ? (
      <Suspense fallback={null}>
        <Preview />
      </Suspense>
    ) : null,
});
