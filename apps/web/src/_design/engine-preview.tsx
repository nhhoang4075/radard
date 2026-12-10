/** Engine page preview with a fake day, no sign-in needed, dev only: /_design/engine. */
import { useEffect, useState } from "react";
import { resetEngineClient, setEngineClient } from "../features/engine/engine-client.ts";
import { EnginePage } from "../features/engine/engine-page.tsx";
import { fixtureEngine } from "../features/engine/fixtures.ts";
import { strings } from "../lib/strings.vi.ts";
import { AppShell } from "../shell/app-shell.tsx";
import { UserFooter } from "../shell/user-footer.tsx";

export function EnginePreview() {
  const [date, setDate] = useState<string>();
  // Set during render so the first query uses the fake client, and again after StrictMode runs the cleanup.
  setEngineClient(fixtureEngine);
  useEffect(() => {
    setEngineClient(fixtureEngine);
    return resetEngineClient;
  });
  return (
    <AppShell
      crumb={strings.nav.items.engine}
      isOwner
      sidebarFooter={<UserFooter name="Dev User" onSignOut={() => {}} />}
    >
      <EnginePage date={date} onDate={setDate} />
    </AppShell>
  );
}
