import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  BUILD_GIVE_UP_MS,
  BUILD_POLL_MS,
  emptyStateOf,
  feedEmptyKind,
  feedPollMs,
} from "../src/features/feed/feed-state.ts";
import { FeedEmpty } from "../src/features/feed/feed-states.tsx";
import { HttpError } from "../src/lib/api.ts";
import { strings } from "../src/lib/strings.vi.ts";

const err = (status: number, state?: string) => new HttpError(status, state);

describe("feedEmptyKind", () => {
  test("maps each daemon state to its view", () => {
    expect(feedEmptyKind(err(404, "building"), 0)).toBe("building");
    expect(feedEmptyKind(err(404, "no_topics"), 0)).toBe("no_topics");
    expect(feedEmptyKind(err(404, "unavailable"), 0)).toBe("unavailable");
  });
  test("building turns into a timeout after the time budget", () => {
    expect(feedEmptyKind(err(404, "building"), BUILD_GIVE_UP_MS - 1)).toBe("building");
    expect(feedEmptyKind(err(404, "building"), BUILD_GIVE_UP_MS)).toBe("building_timeout");
  });
  test("no state (past date), unknown state, other status and non-errors are not new states", () => {
    expect(feedEmptyKind(err(404), 0)).toBeNull();
    expect(feedEmptyKind(err(404, "weird"), 0)).toBeNull();
    expect(feedEmptyKind(err(401, "building"), 0)).toBeNull();
    expect(feedEmptyKind(err(500), 0)).toBeNull();
    expect(feedEmptyKind(new Error("x"), 0)).toBeNull();
    expect(feedEmptyKind(null, 0)).toBeNull();
    expect(emptyStateOf(err(404, "no_topics"))).toBe("no_topics");
  });
});

describe("feedPollMs (polling stop rule)", () => {
  test("polls every few seconds only while building and inside the budget", () => {
    expect(feedPollMs(err(404, "building"), 0)).toBe(BUILD_POLL_MS);
    expect(feedPollMs(err(404, "building"), BUILD_GIVE_UP_MS - 1)).toBe(BUILD_POLL_MS);
  });
  test("stops at the deadline", () => {
    expect(feedPollMs(err(404, "building"), BUILD_GIVE_UP_MS)).toBe(false);
  });
  test("never polls for no_topics, unavailable, other errors or success", () => {
    expect(feedPollMs(err(404, "no_topics"), 0)).toBe(false);
    expect(feedPollMs(err(404, "unavailable"), 0)).toBe(false);
    expect(feedPollMs(err(404), 0)).toBe(false);
    expect(feedPollMs(err(401), 0)).toBe(false);
    expect(feedPollMs(null, 0)).toBe(false);
  });
  test("interval is about 4 seconds and the budget about 3 minutes", () => {
    expect(BUILD_POLL_MS).toBe(4000);
    expect(BUILD_GIVE_UP_MS).toBe(180_000);
  });
});

describe("FeedEmpty", () => {
  const t = strings.feed.states;
  const render = (kind: Parameters<typeof FeedEmpty>[0]["kind"]) =>
    renderToStaticMarkup(
      createElement(FeedEmpty, {
        kind,
        onRetry: () => {},
        topicsAction: createElement("a", { href: "/profile" }, t.noTopics.action),
      }),
    );

  test("building: progress, no retry button", () => {
    const html = render("building");
    expect(html).toContain(t.building.title);
    expect(html).toContain('role="progressbar"');
    expect(html).not.toContain(strings.feed.retry);
  });
  test("building timeout: come back later, with a retry button", () => {
    const html = render("building_timeout");
    expect(html).toContain(t.buildingTimeout.title);
    expect(html).toContain(strings.feed.retry);
    expect(html).not.toContain('role="progressbar"');
  });
  test("no_topics: explains and links to the Profile page", () => {
    const html = render("no_topics");
    expect(html).toContain(t.noTopics.title);
    expect(html).toContain('href="/profile"');
    expect(html).toContain(t.noTopics.action);
  });
  test("unavailable: soft message with a retry button", () => {
    const html = render("unavailable");
    expect(html).toContain(t.unavailable.title);
    expect(html).toContain(strings.feed.retry);
    expect(html).not.toContain('role="progressbar"');
  });
});
