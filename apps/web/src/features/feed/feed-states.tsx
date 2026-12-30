/** Empty-feed states (building, timeout, no topics, unavailable). Small and prop-driven so other screens can reuse them. */
import { Link } from "@tanstack/react-router";
import { CloudOff, Hourglass, ListChecks, Newspaper } from "lucide-react";
import type { ReactNode } from "react";
import { strings } from "../../lib/strings.vi.ts";
import { Button, StatePanel } from "../../ui/index.ts";
import type { FeedEmptyKind } from "./feed-state.ts";

const t = strings.feed.states;

/** The first build is queued or running; the page polls by itself. */
export function BuildingState() {
  return (
    <StatePanel icon={<Newspaper />} title={t.building.title} busy busyLabel={t.building.progress}>
      {t.building.body}
    </StatePanel>
  );
}

/** Polling gave up: come back later, or retry by hand. */
export function BuildTimeoutState({ onRetry }: { onRetry(): void }) {
  return (
    <StatePanel
      icon={<Hourglass />}
      title={t.buildingTimeout.title}
      action={
        <Button variant="secondary" size="sm" onClick={onRetry}>
          {strings.feed.retry}
        </Button>
      }
    >
      {t.buildingTimeout.body}
    </StatePanel>
  );
}

/** No enabled topic: nothing is built until the user picks one. `action` is the link to topic selection. */
export function NoTopicsState({ action }: { action: ReactNode }) {
  return (
    <StatePanel icon={<ListChecks />} title={t.noTopics.title} action={action}>
      {t.noTopics.body}
    </StatePanel>
  );
}

/** Link styled as the primary button, to the topic selection on the Profile page. */
export function ChooseTopicsLink() {
  return (
    <Link to="/profile" className="rd-btn" data-variant="primary" data-size="md">
      {t.noTopics.action}
    </Link>
  );
}

/** Soft error: the build queue is not reachable. No polling, only a manual retry. */
export function UnavailableState({ onRetry }: { onRetry(): void }) {
  return (
    <StatePanel
      icon={<CloudOff />}
      title={t.unavailable.title}
      action={
        <Button variant="secondary" size="sm" onClick={onRetry}>
          {strings.feed.retry}
        </Button>
      }
    >
      {t.unavailable.body}
    </StatePanel>
  );
}

/** Picks the component for a `FeedEmptyKind`. */
export function FeedEmpty({
  kind,
  onRetry,
  topicsAction,
}: {
  kind: FeedEmptyKind;
  onRetry(): void;
  /** Defaults to the real link; the unit tests and previews without a router pass their own. */
  topicsAction?: ReactNode;
}) {
  switch (kind) {
    case "building":
      return <BuildingState />;
    case "building_timeout":
      return <BuildTimeoutState onRetry={onRetry} />;
    case "no_topics":
      return <NoTopicsState action={topicsAction ?? <ChooseTopicsLink />} />;
    case "unavailable":
      return <UnavailableState onRetry={onRetry} />;
  }
}
