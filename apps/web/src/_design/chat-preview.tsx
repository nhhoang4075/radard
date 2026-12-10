/** Chat page preview (fake backend), no sign-in needed, dev only: /_design/chat. */
import { useEffect, useState } from "react";
import { resetChatFetch, setChatFetch } from "../features/chat/chat-client.ts";
import { ChatPage, type ChatSearch } from "../features/chat/chat-page.tsx";
import { fixtureFetch } from "../features/chat/fixtures.ts";
import { fixtureClient } from "../features/feed/fixtures.ts";
import { fetchClient, setFeedClient } from "../lib/feed-client.ts";
import { strings } from "../lib/strings.vi.ts";
import { AppShell } from "../shell/app-shell.tsx";
import { UserFooter } from "../shell/user-footer.tsx";

export function ChatPreview() {
  const [search, setSearch] = useState<ChatSearch>({});
  // Set during render so the first queries use the fixtures, and again in the effect because StrictMode runs the
  // cleanup (restoring the real backends) between the two effect passes.
  const install = () => {
    setChatFetch(fixtureFetch);
    setFeedClient({ ...fetchClient, ...fixtureClient });
  };
  install();
  useEffect(() => {
    install();
    return () => {
      resetChatFetch();
      setFeedClient(fetchClient);
    };
  });
  return (
    <AppShell
      crumb={strings.nav.items.chat}
      sidebarFooter={<UserFooter name="Dev User" onSignOut={() => {}} />}
    >
      <ChatPage search={search} onSearch={setSearch} />
    </AppShell>
  );
}
