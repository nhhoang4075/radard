/**
 * Regression: while the first feed build runs, the page must settle on the "building" state and stay there until the
 * feed arrives. A refetch of a query that never had data used to reset it to "pending" (skeleton) and clear its error,
 * so the screen flickered state -> skeleton -> state on every poll.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { parseHTML } from "linkedom";
import { createElement } from "react";
import type { Root } from "react-dom/client";
import { HttpError } from "../src/lib/api.ts";
import type { FeedClient } from "../src/lib/feed-client.ts";

// A browser-like DOM must exist BEFORE react-query is loaded: it decides at import time whether it runs on a server
// (where refetch intervals are disabled). Hence the dynamic imports below.
const GLOBALS = ["window", "document", "navigator", "HTMLElement", "Node"] as const;
const saved = new Map<string, unknown>();
const dom = parseHTML("<!doctype html><html><body></body></html>").window;
for (const k of GLOBALS) {
  saved.set(k, (globalThis as Record<string, unknown>)[k]);
  Object.defineProperty(globalThis, k, {
    value: k === "document" ? dom.document : (dom as unknown as Record<string, unknown>)[k],
    configurable: true,
    writable: true,
  });
}
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const doc = dom.document as unknown as Document;

const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useFeed } = await import("../src/features/feed/use-feed.ts");
const { fixtureClient } = await import("../src/features/feed/fixtures.ts");
const { fetchClient, setFeedClient } = await import("../src/lib/feed-client.ts");

afterAll(() => {
  for (const k of GLOBALS) {
    const v = saved.get(k);
    if (v === undefined) delete (globalThis as Record<string, unknown>)[k];
    else Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  }
  delete (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
  setFeedClient(fetchClient);
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const WAIT = { pollMs: 25, giveUpMs: 140 };
// The fixture feed answers after a short delay of its own.
const FIXTURE_MS = 400;

/** What the page shows on each render, collapsed so only changes remain. */
function setup(getFeed: FeedClient["getFeed"], wait = WAIT) {
  setFeedClient({ ...fetchClient, ...fixtureClient, getFeed });
  const screens: string[] = [];
  let retry: () => void = () => {};
  const Probe = () => {
    const feed = useFeed(undefined, wait);
    retry = feed.retryFeed;
    const screen =
      feed.emptyKind ?? (feed.isPending ? "skeleton" : feed.isSuccess ? "list" : "error");
    if (screens.at(-1) !== screen) screens.push(screen);
    return null;
  };
  const client = new QueryClient();
  const host = doc.createElement("div");
  doc.body.append(host);
  const root: Root = createRoot(host);
  return {
    screens,
    retry: () => retry(),
    mount: () =>
      act(async () => {
        root.render(createElement(QueryClientProvider, { client }, createElement(Probe)));
      }),
    run: (ms: number) => act(async () => void (await sleep(ms))),
    unmount: () => act(async () => root.unmount()),
  };
}

const building = () => new HttpError(404, "building");

describe("feed page while the first build runs", () => {
  test("building stays on screen between polls and the feed replaces it directly", async () => {
    let calls = 0;
    const t = setup(
      async (q) => {
        await sleep(5);
        if (++calls <= 4) throw building();
        return fixtureClient.getFeed(q);
      },
      { pollMs: 25, giveUpMs: 5000 },
    );
    await t.mount();
    await t.run(300 + FIXTURE_MS);
    expect(calls).toBeGreaterThan(4);
    // One skeleton for the very first load, then "building" without any skeleton, then the list.
    expect(t.screens).toEqual(["skeleton", "building", "list"]);
    await t.unmount();
  });

  test("a manual retry after the wait timed out does not bring the skeleton back", async () => {
    let ready = false;
    const t = setup(async (q) => {
      await sleep(5);
      if (!ready) throw building();
      return fixtureClient.getFeed(q);
    });
    await t.mount();
    await t.run(300);
    expect(t.screens).toEqual(["skeleton", "building", "building_timeout"]);
    ready = true;
    await act(async () => t.retry());
    await t.run(FIXTURE_MS);
    expect(t.screens).toEqual(["skeleton", "building", "building_timeout", "building", "list"]);
    await t.unmount();
  });

  test("a failing retry restarts the wait on the building state, not on the skeleton", async () => {
    const t = setup(async () => {
      await sleep(5);
      throw building();
    });
    await t.mount();
    await t.run(300);
    await act(async () => t.retry());
    await t.run(30);
    expect(t.screens.slice(0, 4)).toEqual(["skeleton", "building", "building_timeout", "building"]);
    expect(t.screens.filter((s) => s === "skeleton")).toHaveLength(1);
    await t.unmount();
  });

  test("unavailable is not polled and a retry keeps the message until the answer", async () => {
    let calls = 0;
    const t = setup(async (q) => {
      await sleep(5);
      if (++calls === 1) throw new HttpError(404, "unavailable");
      return fixtureClient.getFeed(q);
    });
    await t.mount();
    await t.run(120);
    expect(calls).toBe(1);
    await act(async () => t.retry());
    await t.run(FIXTURE_MS);
    expect(t.screens).toEqual(["skeleton", "unavailable", "list"]);
    await t.unmount();
  });
});
