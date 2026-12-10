import { useChat } from "@ai-sdk/react";
import { useQueryClient } from "@tanstack/react-query";
import { DefaultChatTransport } from "ai";
import { PanelRight } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { formatUsd, minutesUntil, splitMinutes } from "../../lib/chat-format.ts";
import { queryKeys } from "../../lib/query-keys.ts";
import { strings } from "../../lib/strings.vi.ts";
import { ShellPanel, useShellPanel } from "../../shell/app-shell.tsx";
import { Button } from "../../ui/index.ts";
import { type ChatErrorInfo, describeChatError, transportFetch } from "./chat-client.ts";
import { latestCitations } from "./chat-parts.ts";
import { CitationsPanel } from "./citations-panel.tsx";
import { Composer } from "./composer.tsx";
import { MessageView } from "./message-view.tsx";
import { SonarFigure } from "./sonar-figure.tsx";
import type { ChatMessage, Usage } from "./types.ts";
import { useStickToBottom } from "./use-stick-bottom.ts";
import { useStoredFlag } from "./use-stored-flag.ts";

function ErrorBar({
  info,
  usage,
  onRetry,
}: {
  info: ChatErrorInfo;
  usage: Usage | undefined;
  onRetry: () => void;
}) {
  const t = strings.chat.errors;
  if (info.kind === "budget") {
    const resetsAt = info.resetsAt ?? usage?.resetsAt;
    const { hours, minutes } = splitMinutes(resetsAt ? minutesUntil(resetsAt) : 0);
    const wait = strings.chat.wait(hours, minutes);
    const spent = info.spentUsd ?? usage?.spentUsd;
    const limit = info.limitUsd ?? usage?.limitUsd;
    return (
      <div className="ch-error" role="alert">
        {spent !== undefined && limit !== undefined
          ? t.budget(formatUsd(spent), formatUsd(limit), wait)
          : t.budgetShort(wait)}
      </div>
    );
  }
  if (info.kind === "login") {
    return (
      <div className="ch-error" role="alert">
        {t.login} <a href="/login">{t.loginAction}</a>
      </div>
    );
  }
  if (info.kind === "owner") {
    return (
      <div className="ch-error" role="alert">
        {t.owner}
      </div>
    );
  }
  return (
    <div className="ch-error" role="alert">
      {info.kind === "busy" ? t.busy : t.generic}
      <Button variant="secondary" size="sm" onClick={onRetry}>
        {t.retry}
      </Button>
    </div>
  );
}

/** One conversation: the streaming `useChat` session, its composer, and the right column for citations. */
export function ChatSession({
  initial,
  threadId,
  draft,
  usage,
  onThread,
}: {
  initial: ChatMessage[];
  threadId: string | null;
  /** Text to put in the composer without sending it. */
  draft?: string;
  usage: Usage | undefined;
  onThread: (t: { id: string; title: string }) => void;
}) {
  const queryClient = useQueryClient();
  const panel = useShellPanel();
  const [eventId, setEventId] = useState<number | null>(null);
  // The thread id is learned from the first `data-thread` part; later sends carry it, so the server appends to that thread.
  const threadRef = useRef<string | null>(threadId);
  const transport = useMemo(
    () =>
      new DefaultChatTransport<ChatMessage>({
        api: "/api/chat",
        fetch: transportFetch,
        // The server trusts only the last user message and loads history from its own store.
        prepareSendMessagesRequest: ({ messages }) => ({
          body: { id: threadRef.current ?? undefined, messages: messages.slice(-1) },
        }),
      }),
    [],
  );
  const refreshLists = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.chatThreads });
    void queryClient.invalidateQueries({ queryKey: queryKeys.chatUsage });
  };
  const chat = useChat<ChatMessage>({
    transport,
    messages: initial,
    onData: (part) => {
      if (part.type === "data-thread") {
        threadRef.current = part.data.id;
        onThread(part.data);
        refreshLists();
      }
    },
    onFinish: refreshLists,
    onError: refreshLists,
  });
  const busy = chat.status === "submitted" || chat.status === "streaming";
  const citations = useMemo(() => latestCitations(chat.messages), [chat.messages]);
  const scroll = useStickToBottom<HTMLDivElement>(chat.messages);
  const failure = chat.error ? describeChatError(chat.error) : null;
  const overBudget = usage !== undefined && usage.limitUsd > 0 && usage.spentUsd >= usage.limitUsd;
  const blocked = failure?.kind === "budget" || failure?.kind === "owner" || overBudget;
  const [sourcesHidden, setSourcesHidden] = useStoredFlag("rd.chat.sourcesHidden");
  const showSources = () => {
    setSourcesHidden(false);
    panel.setOpen(true);
  };
  // Below 1100px the panel is a sheet: closing it must not hide the desktop column.
  const closeSources = () => {
    if (window.matchMedia("(min-width: 1100px)").matches) setSourcesHidden(true);
    panel.setOpen(false);
  };
  const openEvent = (id: number) => {
    setEventId(id);
    setSourcesHidden(false);
    panel.setOpen(true);
  };
  const t = strings.chat;
  return (
    <>
      <div className="ch-main">
        <div className="ch-scroll" ref={scroll.ref} onScroll={scroll.onScroll}>
          {chat.messages.length === 0 ? (
            <div className="ch-empty">
              <SonarFigure />
              <p>{t.empty.title}</p>
              <ul className="ch-examples">
                {t.empty.examples.map((ex) => (
                  <li key={ex}>
                    <button
                      type="button"
                      disabled={blocked}
                      onClick={() => void chat.sendMessage({ text: ex })}
                    >
                      {ex}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="ch-thread-msgs">
              {chat.messages.map((m) => (
                <MessageView key={m.id} message={m} onOpenEvent={openEvent} />
              ))}
              {chat.status === "submitted" ? (
                <div className="ch-thinking" role="status" aria-label={t.thinking}>
                  <i />
                  <i />
                  <i />
                </div>
              ) : null}
            </div>
          )}
        </div>
        <div className="ch-foot">
          {failure ? (
            <ErrorBar info={failure} usage={usage} onRetry={() => void chat.regenerate()} />
          ) : overBudget && usage ? (
            <ErrorBar
              info={{
                kind: "budget",
                resetsAt: usage.resetsAt,
                spentUsd: usage.spentUsd,
                limitUsd: usage.limitUsd,
              }}
              usage={usage}
              onRetry={() => {}}
            />
          ) : null}
          <Composer
            initialText={draft}
            busy={busy}
            disabled={blocked}
            onSend={(text) => void chat.sendMessage({ text })}
            onStop={() => void chat.stop()}
          />
        </div>
        <span className="ch-sources-btn" data-hidden={sourcesHidden ? "" : undefined}>
          <Button variant="ghost" size="sm" onClick={showSources}>
            <PanelRight aria-hidden />
            {t.citations.toggle(citations.length)}
          </Button>
        </span>
      </div>
      <ShellPanel>
        <CitationsPanel
          citations={citations}
          eventId={eventId}
          onOpen={openEvent}
          onBack={() => setEventId(null)}
          onClose={closeSources}
          hidden={sourcesHidden}
        />
      </ShellPanel>
    </>
  );
}
