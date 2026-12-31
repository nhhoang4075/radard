/** The empty-feed states on fake data, for the owner to review: /_design/feed-states?s=all|building|... Dev only. */
import { useNavigate, useSearch } from "@tanstack/react-router";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { resetChatFetch, setChatFetch } from "../features/chat/chat-client.ts";
import { fixtureFetch } from "../features/chat/fixtures.ts";
import { FeedPage, type FeedSearch } from "../features/feed/feed-page.tsx";
import { FeedEmpty } from "../features/feed/feed-states.tsx";
import { fixtureClient } from "../features/feed/fixtures.ts";
import { resetKnowledge } from "../features/knowledge/knowledge-client.ts";
import { HttpError } from "../lib/api.ts";
import { type FeedClient, fetchClient, setFeedClient } from "../lib/feed-client.ts";
import { strings } from "../lib/strings.vi.ts";
import { AppShell } from "../shell/app-shell.tsx";
import { Seg } from "../ui/index.ts";
import { installKnowledgePreview } from "./knowledge-preview.tsx";
import "../features/feed/feed.css";
import "./feed-states-preview.css";

export const FEED_STATE_VIEWS = [
  "all",
  "building",
  "timeout",
  "no_topics",
  "unavailable",
  "feed",
  "ask",
  "live",
] as const;
export type FeedStateView = (typeof FEED_STATE_VIEWS)[number];

/** Fixture client that answers "building" a few times, then the feed: exercises the real polling in `useFeed`. */
function slowBuildClient(failures: number): FeedClient {
  let calls = 0;
  return {
    ...fetchClient,
    ...fixtureClient,
    async getFeed(q) {
      // Like a real round trip, so a refetch spends visible time in flight.
      await new Promise((r) => setTimeout(r, 400));
      if (calls++ < failures) throw new HttpError(404, "building");
      return fixtureClient.getFeed(q);
    },
  };
}

function Card({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="fsd-card">
      <h3>{label}</h3>
      <div className="fsd-card__body">{children}</div>
    </section>
  );
}

const noop = () => {};
const demo = strings.feed.statesDemo;

export function FeedStatesPreview() {
  const { s } = useSearch({ from: "/_design/feed-states" });
  const view: FeedStateView = s ?? "all";
  const navigate = useNavigate();
  const [search, setSearch] = useState<FeedSearch>({});
  const live = useMemo(() => slowBuildClient(4), []);
  const needsFeed = view === "feed" || view === "live" || view === "ask";
  const client = view === "live" ? live : { ...fetchClient, ...fixtureClient };

  // Same pattern as /_design/feed: set during render, and again in the effect (StrictMode runs cleanup between passes).
  if (needsFeed) setFeedClient(client);
  setChatFetch(fixtureFetch);
  installKnowledgePreview();
  useEffect(() => {
    if (needsFeed) setFeedClient(client);
    setChatFetch(fixtureFetch);
    installKnowledgePreview();
    return () => {
      resetChatFetch();
      setFeedClient(fetchClient);
      resetKnowledge();
    };
  });

  return (
    <AppShell crumb={demo.crumb}>
      <div className="fsd">
        <Seg
          label={demo.group}
          value={view}
          options={FEED_STATE_VIEWS.map((v) => ({ value: v, label: demo[v] }))}
          onChange={(v) => void navigate({ to: "/_design/feed-states", search: { s: v } })}
        />
        {view === "all" ? (
          <div className="fsd-grid">
            <Card label={demo.cardBuilding}>
              <FeedEmpty kind="building" onRetry={noop} />
            </Card>
            <Card label={demo.afterThreeMinutes}>
              <FeedEmpty kind="building_timeout" onRetry={noop} />
            </Card>
            <Card label={demo.cardNoTopics}>
              <FeedEmpty kind="no_topics" onRetry={noop} />
            </Card>
            <Card label={demo.cardUnavailable}>
              <FeedEmpty kind="unavailable" onRetry={noop} />
            </Card>
          </div>
        ) : null}
        {view === "building" ||
        view === "timeout" ||
        view === "no_topics" ||
        view === "unavailable" ? (
          <FeedEmpty kind={view === "timeout" ? "building_timeout" : view} onRetry={noop} />
        ) : null}
        {needsFeed ? <FeedPage key={view} search={search} onSearch={setSearch} /> : null}
      </div>
    </AppShell>
  );
}
