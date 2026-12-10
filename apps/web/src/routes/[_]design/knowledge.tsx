import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense } from "react";

const Preview = import.meta.env.DEV
  ? lazy(() =>
      import("../../_design/knowledge-preview.tsx").then((m) => ({ default: m.KnowledgePreview })),
    )
  : null;

// ?entity=<ref> shows one entity, otherwise the list (?q=&type=).
export const Route = createFileRoute("/_design/knowledge")({
  validateSearch: (
    s: Record<string, unknown>,
  ): { entity?: string; q?: string; type?: string; view?: "map" | "overview" } => ({
    ...(s.entity !== undefined ? { entity: String(s.entity) } : {}),
    ...(typeof s.q === "string" ? { q: s.q } : {}),
    ...(typeof s.type === "string" ? { type: s.type } : {}),
    ...(s.view === "map" || s.view === "overview" ? { view: s.view } : {}),
  }),
  component: () =>
    Preview ? (
      <Suspense fallback={null}>
        <Preview />
      </Suspense>
    ) : null,
});
