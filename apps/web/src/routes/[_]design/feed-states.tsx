import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense } from "react";

const Preview = import.meta.env.DEV
  ? lazy(() =>
      import("../../_design/feed-states-preview.tsx").then((m) => ({
        default: m.FeedStatesPreview,
      })),
    )
  : null;

const VIEWS = [
  "all",
  "building",
  "timeout",
  "no_topics",
  "unavailable",
  "feed",
  "ask",
  "live",
] as const;
type View = (typeof VIEWS)[number];

export const Route = createFileRoute("/_design/feed-states")({
  validateSearch: (s: Record<string, unknown>): { s?: View } =>
    VIEWS.includes(s.s as View) ? { s: s.s as View } : {},
  component: () =>
    Preview ? (
      <Suspense fallback={null}>
        <Preview />
      </Suspense>
    ) : null,
});
