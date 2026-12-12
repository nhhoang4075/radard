import type { Source, SourceInput, SourceList } from "./types.ts";

/** Error code of the API (`{ "error": … }`), with the offending field when it names one. */
export class SourcesError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly field?: string,
  ) {
    super(`sources ${status} ${code}`);
  }
}

export type SourcesClient = {
  list(): Promise<SourceList>;
  create(body: SourceInput & { kind: string }): Promise<Source>;
  update(id: number, body: Partial<SourceInput>): Promise<Source>;
  run(id: number): Promise<{ jobId: string }>;
};

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/sources${path}`, {
    method,
    credentials: "same-origin",
    ...(body === undefined
      ? {}
      : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
  });
  const data = (await res.json().catch(() => null)) as { error?: string; field?: string } | null;
  if (!res.ok) throw new SourcesError(res.status, data?.error ?? "failed", data?.field);
  return data as T;
}

const fetchSources: SourcesClient = {
  list: () => call("GET", ""),
  create: (body) => call("POST", "", body),
  update: (id, body) => call("PATCH", `/${id}`, body),
  run: (id) => call("POST", `/${id}/run`),
};

let current = fetchSources;
export const sourcesClient = (): SourcesClient => current;
export const setSourcesClient = (c: SourcesClient): void => {
  current = c;
};
export const resetSourcesClient = (): void => {
  current = fetchSources;
};
