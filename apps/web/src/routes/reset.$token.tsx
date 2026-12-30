import { createFileRoute } from "@tanstack/react-router";
import { ResetPage } from "../features/auth/reset-page.tsx";

// Public, outside the app frame: the token in the link is the credential.
function ResetRoute() {
  const { token } = Route.useParams();
  return <ResetPage key={token} token={token} />;
}

export const Route = createFileRoute("/reset/$token")({ component: ResetRoute });
