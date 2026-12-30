import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense } from "react";

const Preview = import.meta.env.DEV
  ? lazy(() => import("../../_design/users-preview.tsx").then((m) => ({ default: m.UsersPreview })))
  : null;

export const Route = createFileRoute("/_design/users")({
  validateSearch: (s: Record<string, unknown>): { s?: string } =>
    typeof s.s === "string" ? { s: s.s } : {},
  component: () =>
    Preview ? (
      <Suspense fallback={null}>
        <Preview />
      </Suspense>
    ) : null,
});
