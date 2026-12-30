import { createFileRoute } from "@tanstack/react-router";
import { InvitePage } from "../features/auth/invite-page.tsx";

// Public, outside the app frame: the token in the link is the credential.
function InviteRoute() {
  const { token } = Route.useParams();
  return <InvitePage key={token} token={token} />;
}

export const Route = createFileRoute("/invite/$token")({ component: InviteRoute });
