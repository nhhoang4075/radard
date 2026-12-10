import { createFileRoute } from "@tanstack/react-router";
import { ChatPage, type ChatSearch } from "../../features/chat/chat-page.tsx";

// The open conversation lives in the URL: ?thread=<id>. Ids are opaque to the UI; only length and charset are bounded.
const THREAD_ID = /^[\w-]{1,64}$/;

const MAX_ASK = 400;

function validateSearch(s: Record<string, unknown>): ChatSearch {
  if (typeof s.thread === "string" && THREAD_ID.test(s.thread)) return { thread: s.thread };
  // A drafted question from another page ("Tìm hiểu thêm"); it only fills the composer.
  return typeof s.ask === "string" && s.ask.trim() ? { ask: s.ask.slice(0, MAX_ASK) } : {};
}

function ChatRoute() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <ChatPage search={search} onSearch={(next) => void navigate({ search: next, replace: true })} />
  );
}

export const Route = createFileRoute("/_app/chat")({ validateSearch, component: ChatRoute });
