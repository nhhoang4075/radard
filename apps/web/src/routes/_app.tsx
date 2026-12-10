import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { requireSession, SessionError } from "../features/auth/require-session.tsx";
import { useSession } from "../features/auth/use-session.ts";
import { statsQuery } from "../features/dashboard/stats-client.ts";
import { DEFAULT_RANGE } from "../features/dashboard/types.ts";
import { authClient } from "../lib/api.ts";
import { strings } from "../lib/strings.vi.ts";
import { AppShell } from "../shell/app-shell.tsx";
import { UserFooter } from "../shell/user-footer.tsx";

// Signed-in frame: app shell + sidebar footer (name, sign out). Child pages render inside <Outlet/>.
function Layout() {
  const { data } = useSession();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const section = useRouterState({
    select: (s) =>
      s.location.pathname.startsWith("/chat")
        ? "chat"
        : s.location.pathname.startsWith("/entities")
          ? "entities"
          : s.location.pathname.startsWith("/dashboard")
            ? "dashboard"
            : "feed",
  });
  // `/api/me` carries no role: the stats endpoint answers only the project owner, so its success decides the menu.
  const isOwner = useQuery(statsQuery(DEFAULT_RANGE)).isSuccess;
  const onSignOut = async () => {
    await authClient.signOut();
    queryClient.clear(); // drop cached data of the user who just signed out
    await navigate({ to: "/login" });
  };
  return (
    <AppShell
      crumb={strings.nav.items[section]}
      isOwner={isOwner}
      sidebarFooter={<UserFooter name={data?.name ?? ""} onSignOut={() => void onSignOut()} />}
    >
      <Outlet />
    </AppShell>
  );
}

export const Route = createFileRoute("/_app")({
  beforeLoad: ({ context }) => requireSession(context.queryClient),
  errorComponent: SessionError,
  component: Layout,
});
