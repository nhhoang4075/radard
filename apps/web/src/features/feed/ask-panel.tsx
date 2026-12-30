import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Maximize2, X } from "lucide-react";
import { type KeyboardEvent, useState } from "react";
import { queryKeys } from "../../lib/query-keys.ts";
import { strings } from "../../lib/strings.vi.ts";
import { IconButton, Tooltip } from "../../ui/index.ts";
import { chatApi } from "../chat/chat-client.ts";
import { ChatSession } from "../chat/chat-session.tsx";
import "../chat/chat.css";
import { type AskState, chatPageSearch } from "./ask-state.ts";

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
  // Not in the URL: the page owns `?item=` / `?date=`. The thread id (known after the first answer) feeds the "open in full page" link.
  const [threadId, setThreadId] = useState<string | null>(null);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape" && !e.defaultPrevented && !e.nativeEvent.isComposing) onClose();
  };
  return (
    <section className="fd-ask" aria-label={t.title} onKeyDown={onKeyDown}>
      <header className="fd-ask-head">
        <div className="fd-ask-row">
          <span className="rd-label">{t.title}</span>
          <div className="fd-ask-actions">
            <Tooltip text={t.openFull}>
              <Link
                to="/chat"
                search={chatPageSearch(threadId, ask.question)}
                className="rd-icon-btn"
                data-quiet=""
                aria-label={t.openFull}
              >
                <Maximize2 aria-hidden />
              </Link>
            </Tooltip>
            <IconButton quiet label={t.close} onClick={onClose}>
              <X aria-hidden />
            </IconButton>
          </div>
        </div>
        <p className="fd-ask-about" title={ask.title}>
          {t.about(ask.title)}
        </p>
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
