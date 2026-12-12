/** Profile page preview with a fake profile, no sign-in needed, dev only: /_design/profile. */
import { useEffect, useState } from "react";
import { fixtureProfileClient } from "../features/profile/fixtures.ts";
import { resetProfileClient, setProfileClient } from "../features/profile/profile-client.ts";
import { ProfilePage } from "../features/profile/profile-page.tsx";
import { strings } from "../lib/strings.vi.ts";
import { AppShell } from "../shell/app-shell.tsx";
import { UserFooter } from "../shell/user-footer.tsx";

export function ProfilePreview() {
  const [fake] = useState(fixtureProfileClient);
  // Set during render so the first query uses the fake client, and again after StrictMode runs the cleanup.
  setProfileClient(fake);
  useEffect(() => {
    setProfileClient(fake);
    return resetProfileClient;
  });
  return (
    <AppShell
      crumb={strings.nav.items.profile}
      sidebarFooter={<UserFooter name="Dev User" onSignOut={() => {}} />}
    >
      <ProfilePage />
    </AppShell>
  );
}
