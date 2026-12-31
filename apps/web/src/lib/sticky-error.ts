/**
 * A query that has never had data goes back to `pending` (error cleared) at the start of EVERY refetch, so a screen
 * that polls or retries while the answer is an error flickers error -> loading -> error. This keeps the last error
 * on screen until the query produces data or a new answer, so "loading" only shows for the very first load.
 */
import { useRef } from "react";

type Status = "pending" | "error" | "success";
export type Held = { error: unknown } | null;
export type Settled = { held: Held; isPending: boolean; isError: boolean; error: unknown };

export function settle(status: Status, error: unknown, held: Held): Settled {
  if (status === "error") return { held: { error }, isPending: false, isError: true, error };
  if (status === "success") return { held: null, isPending: false, isError: false, error: null };
  // pending: first load (nothing held) stays pending; a refetch after an error keeps showing that error.
  return held
    ? { held, isPending: false, isError: true, error: held.error }
    : { held, isPending: true, isError: false, error: null };
}

/** `key` identifies the query (a new key forgets the held error: it belongs to another query). */
export function useStickyError(key: string, status: Status, error: unknown) {
  const ref = useRef<{ key: string; held: Held }>({ key, held: null });
  if (ref.current.key !== key) ref.current = { key, held: null };
  const s = settle(status, error, ref.current.held);
  ref.current.held = s.held;
  return { ...s, ref };
}
