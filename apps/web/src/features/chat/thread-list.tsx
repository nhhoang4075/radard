import { useQuery } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { formatUsd, minutesUntil, splitMinutes } from "../../lib/chat-format.ts";
import { queryKeys } from "../../lib/query-keys.ts";
import { strings } from "../../lib/strings.vi.ts";
import { Button, IconButton, Skeleton, State } from "../../ui/index.ts";
import { chatApi } from "./chat-client.ts";
import type { Usage } from "./types.ts";

function UsageMeter({ usage }: { usage: Usage }) {
  const t = strings.chat.usage;
  const ratio = usage.limitUsd > 0 ? Math.min(usage.spentUsd / usage.limitUsd, 1) : 1;
  const { hours, minutes } = splitMinutes(minutesUntil(usage.resetsAt));
  return (
    <div className="ch-usage">
      <div className="ch-usage-row">
        <span>{t.label}</span>
        <span className="rd-mono">
          {t.amounts(formatUsd(usage.spentUsd), formatUsd(usage.limitUsd))}
        </span>
      </div>
      <div className="ch-usage-bar" aria-hidden="true">
        <i
          style={{ width: `${Math.round(ratio * 100)}%` }}
          data-full={ratio >= 1 ? "" : undefined}
        />
      </div>
      <div className="ch-usage-reset">{t.resets(strings.chat.wait(hours, minutes))}</div>
    </div>
  );
}

export function ThreadList({
  activeId,
  usage,
  onOpen,
  onNew,
  onDelete,
}: {
  activeId: string | null;
  usage: Usage | undefined;
  onOpen: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
}) {
  const t = strings.chat;
  const q = useQuery({
    queryKey: queryKeys.chatThreads,
    queryFn: chatApi.threads,
    retry: false,
  });
  const [confirming, setConfirming] = useState<string | null>(null);
  return (
    <div className="ch-threads">
      <Button variant="secondary" size="sm" onClick={onNew}>
        <Plus aria-hidden />
        {t.newChat}
      </Button>
      <span className="rd-label">{t.threads}</span>
      <div className="ch-thread-scroll">
        {q.isPending ? (
          <>
            <Skeleton width="85%" style={{ marginBottom: 10 }} />
            <Skeleton width="70%" style={{ marginBottom: 10 }} />
            <Skeleton width="78%" />
          </>
        ) : null}
        {q.isError ? <State>{t.threadsError}</State> : null}
        {q.data && q.data.length === 0 ? <State>{t.noThreads}</State> : null}
        <ul>
          {(q.data ?? []).map((th) => (
            <li key={th.id} data-active={th.id === activeId ? "" : undefined}>
              {confirming === th.id ? (
                <div className="ch-confirm" role="alert">
                  <span>{t.deleteAsk}</span>
                  <div>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => {
                        setConfirming(null);
                        onDelete(th.id);
                      }}
                    >
                      {t.deleteYes}
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setConfirming(null)}>
                      {t.deleteNo}
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    className="ch-thread"
                    aria-current={th.id === activeId ? "true" : undefined}
                    onClick={() => onOpen(th.id)}
                  >
                    {th.title || t.untitled}
                  </button>
                  <span className="ch-thread-del">
                    <IconButton
                      label={t.deleteThread(th.title || t.untitled)}
                      onClick={() => setConfirming(th.id)}
                    >
                      <Trash2 aria-hidden />
                    </IconButton>
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
      </div>
      {usage ? <UsageMeter usage={usage} /> : null}
    </div>
  );
}
