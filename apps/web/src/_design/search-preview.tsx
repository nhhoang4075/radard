/** Search page preview with fake results, no sign-in needed, dev only: /_design/search. */
import { useEffect, useState } from "react";
import { fixtureEvent, fixtureSearch } from "../features/search/fixtures.ts";
import { resetSearchFetch, setSearchFetch } from "../features/search/search-client.ts";
import { SearchPage } from "../features/search/search-page.tsx";
import type { SearchState } from "../features/search/search-params.ts";
import { fetchClient, setFeedClient } from "../lib/feed-client.ts";
import { strings } from "../lib/strings.vi.ts";
import { AppShell } from "../shell/app-shell.tsx";
import { UserFooter } from "../shell/user-footer.tsx";

export function SearchPreview() {
  const [search, setSearch] = useState<SearchState>({ q: "MCP" });
  // Set during render so the first queries use the fixtures, and again in the effect (StrictMode runs the cleanup).
  const install = () => {
    setSearchFetch(fixtureSearch);
    setFeedClient({ ...fetchClient, getEvent: fixtureEvent });
  };
  install();
  useEffect(() => {
    install();
    return () => {
      resetSearchFetch();
      setFeedClient(fetchClient);
    };
  });
  return (
    <AppShell
      crumb={strings.nav.items.search}
      sidebarFooter={<UserFooter name="Dev User" onSignOut={() => {}} />}
    >
      <SearchPage search={search} onSearch={setSearch} />
    </AppShell>
  );
}
