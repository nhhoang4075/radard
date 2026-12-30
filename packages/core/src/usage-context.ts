/**
 * Who a model call is for. Work done for one profile (a web request, a feed build, a "For me?" answer) runs inside
 * `runWithUsageProfile(profileId, ...)`; the usage sink reads `currentUsageProfile()` when it records the call, so
 * `llm_calls.profile_id` says whose spend it was without changing any provider signature. Shared work (summaries, document
 * processing) runs outside any profile, or inside `runWithUsageProfile(null, ...)` to clear an outer one, and records `null`.
 */
import { AsyncLocalStorage } from "node:async_hooks";

const store = new AsyncLocalStorage<{ profileId: number | null }>();

export function runWithUsageProfile<T>(profileId: number | null, fn: () => T): T {
  return store.run({ profileId }, fn);
}

/** The profile the running work is for, or `null` for shared work. */
export function currentUsageProfile(): number | null {
  return store.getStore()?.profileId ?? null;
}
