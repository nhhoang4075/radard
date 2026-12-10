/** Sources page preview with fake sources, no sign-in needed, dev only: /_design/sources. */
import { useEffect, useState } from "react";
import { fixtureSourcesClient } from "../features/sources/fixtures.ts";
import { resetSourcesClient, setSourcesClient } from "../features/sources/sources-client.ts";
import { SourcesPage } from "../features/sources/sources-page.tsx";
import { strings } from "../lib/strings.vi.ts";
import { AppShell } from "../shell/app-shell.tsx";
import { UserFooter } from "../shell/user-footer.tsx";

export function SourcesPreview() {
  const [fake] = useState(fixtureSourcesClient);
  // Set during render so the first query uses the fake client, and again after StrictMode runs the cleanup.
  setSourcesClient(fake);
  useEffect(() => {
    setSourcesClient(fake);
    return resetSourcesClient;
  });
  return (
    <AppShell
      crumb={strings.nav.items.sources}
      isOwner
      sidebarFooter={<UserFooter name="Dev User" onSignOut={() => {}} />}
    >
      <SourcesPage />
    </AppShell>
  );
}
