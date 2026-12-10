import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { List, PanelLeftClose, PanelLeftOpen, X } from "lucide-react";
import { useEffect, useState } from "react";
import { HttpError } from "../../lib/api.ts";
import { queryKeys } from "../../lib/query-keys.ts";
import { strings } from "../../lib/strings.vi.ts";
import { Button, IconButton, Skeleton, State } from "../../ui/index.ts";
import { chatApi, describeChatError } from "./chat-client.ts";
import { ChatSession } from "./chat-session.tsx";
import { ThreadList } from "./thread-list.tsx";
import { useStoredFlag } from "./use-stored-flag.ts";
import "./chat.css";

export type ChatSearch = { thread?: string; ask?: string };

/** Title row; it holds the buttons that bring the thread list back (hidden column, or drawer on phones). */
function ChatBar({
  listHidden,
  onShowList,
  onOpenList,
}: {
  listHidden: boolean;
  onShowList: () => void;
  onOpenList: () => void;
}) {
  const t = strings.chat;
  return (
    <div className="ch-bar">
      <span className="ch-list-btn">
        <Button variant="secondary" size="sm" onClick={onOpenList}>
          <List aria-hidden />
          {t.threads}
        </Button>
      </span>
      {listHidden ? (
        <span className="ch-side-show">
          <IconButton quiet label={t.showThreads} onClick={onShowList}>
            <PanelLeftOpen aria-hidden />
          </IconButton>
        </span>
      ) : null}
      <h1 className="rd-sr">{t.title}</h1>
    </div>
  );
}

/**
 * `thread` in the URL is the open conversation. A session is remounted (new `key`) only when the URL points to a
 * different conversation than the one on screen; learning the id of a brand-new conversation from the stream
 * updates the URL but keeps the same session, so the answer that is streaming is not interrupted.
 */
export function ChatPage({
  search,
  onSearch,
}: {
  search: ChatSearch;
  onSearch: (next: ChatSearch) => void;
}) {
  const t = strings.chat;
  const queryClient = useQueryClient();
  const [session, setSession] = useState<{ key: number; threadId: string | null; load: boolean }>({
    key: 0,
    threadId: search.thread ?? null,
    load: search.thread !== undefined,
  });
  const [listOpen, setListOpen] = useState(false);
  const [listHidden, setListHidden] = useStoredFlag("rd.chat.listHidden");

  useEffect(() => {
    const wanted = search.thread ?? null;
    setSession((s) =>
      s.threadId === wanted ? s : { key: s.key + 1, threadId: wanted, load: wanted !== null },
    );
  }, [search.thread]);

  const usage = useQuery({ queryKey: queryKeys.chatUsage, queryFn: chatApi.usage, retry: false });
  const thread = useQuery({
    queryKey: queryKeys.chatThread(session.threadId ?? ""),
    queryFn: () => chatApi.thread(session.threadId ?? ""),
    enabled: session.load && session.threadId !== null,
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const remove = useMutation({
    mutationFn: chatApi.remove,
    onSuccess: (_d, id) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.chatThreads });
      if (id === session.threadId) onSearch({});
    },
  });

  const denied = [usage.error, thread.error].map((e) => (e ? describeChatError(e) : null));
  const gate = denied.find((d) => d?.kind === "owner" || d?.kind === "login");
  if (gate) {
    return (
      <State>
        {gate.kind === "owner" ? t.errors.owner : t.errors.login}
        {gate.kind === "login" ? <a href="/login"> {t.errors.loginAction}</a> : null}
      </State>
    );
  }

  const go = (next: ChatSearch) => {
    setListOpen(false);
    onSearch(next);
  };
  const missing = thread.error instanceof HttpError && thread.error.status === 404;
  return (
    <div className="ch-page" data-list-hidden={listHidden ? "" : undefined}>
      <aside className="ch-side" data-open={listOpen ? "" : undefined}>
        <span className="ch-side-hide">
          <IconButton quiet label={t.hideThreads} onClick={() => setListHidden(true)}>
            <PanelLeftClose aria-hidden />
          </IconButton>
        </span>
        <span className="ch-side-close">
          <IconButton label={strings.shell.close} onClick={() => setListOpen(false)}>
            <X aria-hidden />
          </IconButton>
        </span>
        <ThreadList
          activeId={session.threadId}
          usage={usage.data}
          onOpen={(id) => go({ thread: id })}
          onNew={() => go({})}
          onDelete={(id) => remove.mutate(id)}
        />
      </aside>
      <div className="ch-body">
        <ChatBar
          listHidden={listHidden}
          onShowList={() => setListHidden(false)}
          onOpenList={() => setListOpen(true)}
        />
        {session.load && thread.isPending ? (
          <div className="ch-loading">
            <Skeleton width="60%" style={{ marginBottom: 12 }} />
            <Skeleton width="85%" style={{ marginBottom: 12 }} />
            <Skeleton width="45%" />
          </div>
        ) : session.load && thread.isError ? (
          <State>
            {missing ? t.threadMissing : t.threadLoadError}
            <div>
              <Button variant="secondary" size="sm" onClick={() => go({})}>
                {t.newChat}
              </Button>
            </div>
          </State>
        ) : (
          <ChatSession
            key={session.key}
            initial={thread.data?.messages ?? []}
            threadId={session.threadId}
            draft={search.ask}
            usage={usage.data}
            onThread={(th) => {
              setSession((s) => ({ ...s, threadId: th.id }));
              onSearch({ thread: th.id });
            }}
          />
        )}
      </div>
    </div>
  );
}
