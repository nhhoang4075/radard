/** Feed page preview (fake data), no sign-in needed, dev only: /_design/feed. */
import { useEffect, useState } from "react";
import { FeedPage, type FeedSearch } from "../features/feed/feed-page.tsx";
import { fixtureClient } from "../features/feed/fixtures.ts";
import { resetKnowledge } from "../features/knowledge/knowledge-client.ts";
import { fetchClient, setFeedClient } from "../lib/feed-client.ts";
import { strings } from "../lib/strings.vi.ts";
import { AppShell } from "../shell/app-shell.tsx";
import { installKnowledgePreview } from "./knowledge-preview.tsx";

export function FeedPreview() {
  const [search, setSearch] = useState<FeedSearch>({});
  // Fixtures only on this page. Set during render so the first queries use them, and again in the effect
  // because StrictMode runs the cleanup (restoring the real client) between the two effect passes.
  const preview = { ...fetchClient, ...fixtureClient };
  setFeedClient(preview);
  installKnowledgePreview(); // entity chips link to the knowledge preview
  useEffect(() => {
    setFeedClient(preview);
    installKnowledgePreview();
    return () => {
      setFeedClient(fetchClient);
      resetKnowledge();
    };
  });
  return (
    <AppShell crumb={strings.nav.items.feed}>
      <FeedPage search={search} onSearch={setSearch} />
    </AppShell>
  );
}
