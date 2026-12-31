/**
 * Pure rules for the empty-feed states the daemon reports in the 404 body of `GET /api/feed` (`state`).
 * Kept free of React so the polling stop rule and the state-to-view mapping can be unit tested.
 */
import { HttpError } from "../../lib/api.ts";
import type { FeedEmptyState } from "./types.ts";

/** While the first build runs, ask again this often. */
export const BUILD_POLL_MS = 4000;
/** After this long without a feed, stop polling and let the user retry by hand. */
export const BUILD_GIVE_UP_MS = 3 * 60 * 1000;

/** What the empty area of the feed page shows; `null` = not one of the new states. */
export type FeedEmptyKind = "building" | "building_timeout" | "no_topics" | "unavailable";

const STATES: readonly string[] = [
  "building",
  "no_topics",
  "unavailable",
] satisfies FeedEmptyState[];

/** The daemon's `state` of a "no snapshot" error, or undefined for any other error. */
export function emptyStateOf(error: unknown): FeedEmptyState | undefined {
  if (!(error instanceof HttpError) || error.status !== 404) return undefined;
  return error.state !== undefined && STATES.includes(error.state)
    ? (error.state as FeedEmptyState)
    : undefined;
}

/** Timings of the "building" wait; the defaults are the product values, tests pass short ones. */
export type FeedWait = { pollMs?: number; giveUpMs?: number };

/** `elapsedMs` = time since the first `building` answer of this wait. */
export function feedEmptyKind(
  error: unknown,
  elapsedMs: number,
  { giveUpMs = BUILD_GIVE_UP_MS }: FeedWait = {},
): FeedEmptyKind | null {
  const state = emptyStateOf(error);
  if (state === undefined) return null;
  if (state === "building") return elapsedMs >= giveUpMs ? "building_timeout" : "building";
  return state;
}

/** Refetch interval for the feed query: poll only while building and inside the time budget. */
export function feedPollMs(error: unknown, elapsedMs: number, wait: FeedWait = {}): number | false {
  return feedEmptyKind(error, elapsedMs, wait) === "building"
    ? (wait.pollMs ?? BUILD_POLL_MS)
    : false;
}
