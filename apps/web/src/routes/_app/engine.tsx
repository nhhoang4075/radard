import { createFileRoute } from "@tanstack/react-router";
import { EnginePage } from "../../features/engine/engine-page.tsx";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function EngineRoute() {
  const { date } = Route.useSearch();
  const navigate = Route.useNavigate();
  return <EnginePage date={date} onDate={(d) => void navigate({ search: { date: d } })} />;
}

export const Route = createFileRoute("/_app/engine")({
  validateSearch: (s: Record<string, unknown>): { date?: string } =>
    typeof s.date === "string" && DATE.test(s.date) ? { date: s.date } : {},
  component: EngineRoute,
});
