import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { HttpError } from "../../lib/api.ts";
import { getFeedClient } from "../../lib/feed-client.ts";
import { todayVN } from "../../lib/format.ts";
import { queryKeys } from "../../lib/query-keys.ts";
import {
  BUILD_GIVE_UP_MS,
  emptyStateOf,
  type FeedEmptyKind,
  feedEmptyKind,
  feedPollMs,
} from "./feed-state.ts";
import type { FeedbackState, FeedItem, FeedPage } from "./types.ts";

/** Polling interval while today's snapshot does not exist yet (decision 10/11/2026); stops once it exists. */
export const POLL_MS = 5000;

export function useFeedDates() {
  return useQuery({
    queryKey: queryKeys.feedDates,
    queryFn: () => getFeedClient().getDates(),
    refetchInterval: (q) =>
      q.state.data?.dates.some((d) => d.date === todayVN()) ? false : POLL_MS,
  });
}

/**
 * Feed for one day by cursor; empty `date` = the latest day the server picks.
 * Also reports why the feed is empty (`emptyKind`) and, while the first build runs, polls every few seconds until the
 * feed arrives or the time budget is spent; `retryFeed` restarts that wait by hand.
 */
export function useFeed(date: string | undefined) {
  // Start of the current "building" wait; null when not waiting.
  const buildStart = useRef<number | null>(null);
  const [, rerender] = useState(0);
  const elapsed = () => (buildStart.current === null ? 0 : Date.now() - buildStart.current);

  const query = useInfiniteQuery({
    queryKey: queryKeys.feed(date),
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => {
      try {
        const page = await getFeedClient().getFeed({
          ...(date ? { date } : {}),
          cursor: pageParam,
        });
        buildStart.current = null;
        return page;
      } catch (e) {
        if (emptyStateOf(e) === "building") buildStart.current ??= Date.now();
        else buildStart.current = null;
        throw e;
      }
    },
    getNextPageParam: (last: FeedPage) => last.nextCursor ?? undefined,
    // A 404 is an answer, not a glitch: show it now instead of retrying with back-off.
    retry: (count, error) => !(error instanceof HttpError && error.status === 404) && count < 3,
    refetchInterval: (q) => feedPollMs(q.state.error, elapsed()),
  });

  const emptyKind: FeedEmptyKind | null = query.isError
    ? feedEmptyKind(query.error, elapsed())
    : null;

  // Polling stops by itself at the deadline, so nothing re-renders then: schedule that re-render.
  const building = query.isError && emptyStateOf(query.error) === "building";
  useEffect(() => {
    if (!building) return;
    const left = Math.max(BUILD_GIVE_UP_MS - (Date.now() - (buildStart.current ?? Date.now())), 0);
    const t = setTimeout(() => rerender((n) => n + 1), left + 50);
    return () => clearTimeout(t);
  }, [building]);

  const retryFeed = () => {
    buildStart.current = null;
    void query.refetch();
  };
  return { ...query, emptyKind, retryFeed };
}

/** Optimistic update of an item's feedback across all loaded pages; returns a rollback function. */
export function useFeedbackPatch() {
  const qc = useQueryClient();
  return (feedItemId: number, next: FeedbackState) => {
    const snapshots = qc.getQueriesData<{ pages: FeedPage[]; pageParams: unknown[] }>({
      queryKey: ["feed"],
    });
    for (const [key, data] of snapshots) {
      if (!data) continue;
      qc.setQueryData(key, {
        ...data,
        pages: data.pages.map((p) => ({
          ...p,
          items: p.items.map((i: FeedItem) =>
            i.feedItemId === feedItemId ? { ...i, feedback: next } : i,
          ),
        })),
      });
    }
    return () => {
      for (const [key, data] of snapshots) qc.setQueryData(key, data);
    };
  };
}
