import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense } from "react";

const Demo = import.meta.env.DEV
  ? lazy(() => import("../../_design/map-demo/map-demo.tsx").then((m) => ({ default: m.MapDemo })))
  : null;

export const Route = createFileRoute("/_design/map")({
  validateSearch: (s: Record<string, unknown>): { v?: "a" | "b" } =>
    s.v === "a" || s.v === "b" ? { v: s.v } : {},
  component: () =>
    Demo ? (
      <Suspense fallback={null}>
        <Demo />
      </Suspense>
    ) : null,
});
