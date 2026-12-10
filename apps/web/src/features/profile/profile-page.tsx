/** "Hồ sơ và chủ đề": what radard knows about the user, where it sends the digest, and the followed topics. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "../../lib/query-keys.ts";
import { strings } from "../../lib/strings.vi.ts";
import { Button, Skeleton, State } from "../../ui/index.ts";
import { AboutCard } from "./about-card.tsx";
import { ChannelCard } from "./channel-card.tsx";
import { profileClient } from "./profile-client.ts";
import { errorText } from "./profile-errors.ts";
import { TasteCard } from "./taste-card.tsx";
import { TopicsCard } from "./topics-card.tsx";
import "./profile.css";

export function ProfilePage() {
  const t = strings.profile;
  const queryClient = useQueryClient();
  const q = useQuery({
    queryKey: queryKeys.profile,
    queryFn: () => profileClient().get(),
    retry: false,
  });
  const reload = () => void queryClient.invalidateQueries({ queryKey: queryKeys.profile });
  // Held here because saving the description (one card) asks for suggestions (the other card).
  const suggest = useMutation({ mutationFn: () => profileClient().suggest() });

  if (q.isPending) {
    return (
      <div className="pf-page" aria-busy="true">
        <Skeleton height="180px" />
        <Skeleton height="180px" />
      </div>
    );
  }
  if (q.isError) {
    return (
      <div className="pf-page">
        <State title={errorText(q.error)}>
          <Button onClick={() => void q.refetch()}>{t.retry}</Button>
        </State>
      </div>
    );
  }
  return (
    <div className="pf-page">
      <AboutCard
        profile={q.data}
        onSaved={() => {
          reload();
          suggest.mutate();
        }}
      />
      <ChannelCard profile={q.data} />
      <TopicsCard
        profile={q.data}
        suggestions={suggest.data ?? null}
        suggesting={suggest.isPending}
        suggestError={suggest.error}
        onSaved={() => {
          suggest.reset();
          reload();
        }}
      />
      {q.data.taste ? <TasteCard taste={q.data.taste} onSaved={reload} /> : null}
    </div>
  );
}
