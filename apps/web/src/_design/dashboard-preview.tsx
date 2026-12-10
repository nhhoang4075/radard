/** Dashboard preview (fake numbers), no sign-in needed, dev only: /_design/dashboard. */
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect } from "react";
import { DashboardPage } from "../features/dashboard/dashboard-page.tsx";
import { fixtureStats } from "../features/dashboard/fixtures.ts";
import { resetStatsClient, setStatsClient } from "../features/dashboard/stats-client.ts";
import { DEFAULT_RANGE } from "../features/dashboard/types.ts";
import { strings } from "../lib/strings.vi.ts";
import { AppShell } from "../shell/app-shell.tsx";

export function DashboardPreview() {
  const { range } = useSearch({ from: "/_design/dashboard" });
  const navigate = useNavigate();
  // Same install pattern as the chat preview: during render, and again after StrictMode runs the cleanup.
  setStatsClient(fixtureStats);
  useEffect(() => {
    setStatsClient(fixtureStats);
    return resetStatsClient;
  });
  return (
    <AppShell crumb={strings.nav.items.dashboard} isOwner>
      <DashboardPage
        range={range ?? DEFAULT_RANGE}
        onRange={(next) =>
          void navigate({ to: "/_design/dashboard", search: { range: next }, replace: true })
        }
      />
    </AppShell>
  );
}
