import { createFileRoute } from "@tanstack/react-router";
import { EntityPage } from "../../features/knowledge/entity-page.tsx";
import { parseEntityId } from "../../features/knowledge/entity-view.ts";

function EntityRoute() {
  const { ref } = Route.useParams();
  return <EntityPage key={ref} id={parseEntityId(ref)} />;
}

export const Route = createFileRoute("/_app/entities/$ref")({ component: EntityRoute });
