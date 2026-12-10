import { createFileRoute } from "@tanstack/react-router";
import { ChatPage, type ChatSearch } from "../../features/chat/chat-page.tsx";

// The open conversation lives in the URL: ?thread=<id>. Ids are opaque to the UI; only length and charset are bounded.
const THREAD_ID = /^[\w-]{1,64}$/;

function validateSearch(s: Record<string, unknown>): ChatSearch {
  return typeof s.thread === "string" && THREAD_ID.test(s.thread) ? { thread: s.thread } : {};
}

function ChatRoute() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <ChatPage search={search} onSearch={(next) => void navigate({ search: next, replace: true })} />
  );
}

export const Route = createFileRoute("/_app/chat")({ validateSearch, component: ChatRoute });
