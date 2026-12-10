/**
 * Pairs each item with its position as a key. For lists that only grow at the end (streamed message parts and
 * text blocks) the position is a stable identity, so attach it once here instead of using the map index at each call site.
 */
export const keyed = <T>(xs: readonly T[]) => xs.map((x, k) => ({ x, k }));
