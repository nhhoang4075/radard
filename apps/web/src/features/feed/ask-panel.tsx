import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { type KeyboardEvent, useState } from "react";
import { queryKeys } from "../../lib/query-keys.ts";
import { strings } from "../../lib/strings.vi.ts";
import { IconButton } from "../../ui/index.ts";
import { chatApi } from "../chat/chat-client.ts";
import { ChatSession } from "../chat/chat-session.tsx";
import "../chat/chat.css";
import type { AskState } from "./ask-state.ts";

/**
 * The chat docked in the right column of the Điểm tin page, in place of the item detail. It reuses `ChatSession`
 * (thread, composer, streaming, citations, limit messages). The conversation lives while the panel is open and is
 * replaced only by a new question; the thread is also saved server-side, so it stays in the Hỏi Sonar history.
 */
export function AskPanel({
  ask,
  onClose,
}: {
  ask: NonNullable<AskState["current"]>;
  onClose: () => void;
}) {
  const t = strings.feed.ask;
  const usage = useQuery({ queryKey: queryKeys.chatUsage, queryFn: chatApi.usage, retry: false });
  // Not in the URL: the page owns `?item=` / `?date=`; the thread id is only needed by the session itself.
  const [, setThreadId] = useState<string | null>(null);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape" && !e.defaultPrevented && !e.nativeEvent.isComposing) onClose();
  };
  return (
    <section className="fd-ask" aria-label={t.title} onKeyDown={onKeyDown}>
      <header className="fd-ask-head">
        <div className="fd-ask-title">
          <span className="rd-label">{t.title}</span>
          <p title={ask.title}>{t.about(ask.title)}</p>
        </div>
        <IconButton label={t.close} onClick={onClose}>
          <X aria-hidden />
        </IconButton>
      </header>
      <div className="fd-ask-body">
        <ChatSession
          key={ask.nonce}
          initial={[]}
          threadId={null}
          draft={ask.question}
          usage={usage.data}
          onThread={(th) => setThreadId(th.id)}
          sourcesIn="inline"
          autoFocus
        />
      </div>
    </section>
  );
}
