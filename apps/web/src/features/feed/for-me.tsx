import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { MessageSquare, Sparkles } from "lucide-react";
import { getFeedClient } from "../../lib/feed-client.ts";
import { queryKeys } from "../../lib/query-keys.ts";
import { strings } from "../../lib/strings.vi.ts";
import { Button, Skeleton } from "../../ui/index.ts";
import { ForMeError } from "./types.ts";

/**
 * "Với tôi?" (decision 11/11/2026): calls the model on tap, the result is clearly labelled as inference, with cache on the server
 * (`cached`) and on the client (reopening shows it at once). "Tìm hiểu thêm" opens Hỏi Sonar with a drafted question
 * about this event; nothing is sent until the owner presses send.
 */
export function ForMeZone({
  eventId,
  title,
  onAsk,
}: {
  eventId: number;
  title: string;
  /** Open the drafted question in a chat docked beside the list; without it the button goes to the Hỏi Sonar page. */
  onAsk?: (q: { eventId: number; title: string; question: string }) => void;
}) {
  const t = strings.feed.forMe;
  const navigate = useNavigate();
  const q = useQuery({
    queryKey: queryKeys.forMe(eventId),
    queryFn: async () => getFeedClient().forMe(eventId),
    enabled: false,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
  const loading = q.isFetching;
  const errKind = q.error instanceof ForMeError ? q.error.kind : "other";
  return (
    <div className="fd-forme">
      <div className="fd-forme-row">
        <Button
          variant="secondary"
          icon={<Sparkles aria-hidden />}
          disabled={loading}
          aria-busy={loading}
          onClick={() => !q.data && void q.refetch()}
        >
          {loading ? t.loading : t.button}
        </Button>
        <Button
          variant="secondary"
          icon={<MessageSquare aria-hidden />}
          onClick={() => {
            const question = t.question(title, eventId);
            if (onAsk) onAsk({ eventId, title, question });
            else void navigate({ to: "/chat", search: { ask: question } });
          }}
        >
          {t.learnMore}
        </Button>
      </div>
      {loading ? (
        <div className="fd-forme-res" role="status">
          <Skeleton width="94%" style={{ marginBottom: 8 }} />
          <Skeleton width="80%" style={{ marginBottom: 8 }} />
          <Skeleton width="55%" />
        </div>
      ) : null}
      {!loading && q.data ? (
        <div className="fd-forme-res">
          <p>{q.data.text}</p>
          <small>{t.note}</small>
        </div>
      ) : null}
      {!loading && q.isError ? (
        <div className="fd-forme-res" role="alert">
          <p>{t.errors[errKind]}</p>
          {errKind !== "limit" ? (
            <Button variant="ghost" size="sm" onClick={() => void q.refetch()}>
              {t.retry}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
