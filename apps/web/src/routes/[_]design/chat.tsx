import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense } from "react";

const Preview = import.meta.env.DEV
  ? lazy(() => import("../../_design/chat-preview.tsx").then((m) => ({ default: m.ChatPreview })))
  : null;

export const Route = createFileRoute("/_design/chat")({
  component: () =>
    Preview ? (
      <Suspense fallback={null}>
        <Preview />
      </Suspense>
    ) : null,
});
