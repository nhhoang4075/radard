import { useLayoutEffect, useRef } from "react";

const NEAR = 96; // px from the bottom that still counts as "following the answer"

/** Keeps a scroll container pinned to the bottom while content grows, unless the reader scrolled up. */
export function useStickToBottom<T extends HTMLElement>(dep: unknown) {
  const ref = useRef<T>(null);
  const stuck = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `dep` is the content version; the effect re-runs on every change on purpose.
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && stuck.current) el.scrollTop = el.scrollHeight;
  }, [dep]);
  const onScroll = () => {
    const el = ref.current;
    if (el) stuck.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR;
  };
  return { ref, onScroll };
}
