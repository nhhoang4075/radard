import { HttpError } from "../../lib/api.ts";
import type { EngineData } from "./types.ts";

export type EngineClient = (date: string | undefined) => Promise<EngineData>;

const fetchEngine: EngineClient = async (date) => {
  const res = await fetch(`/api/engine${date ? `?date=${date}` : ""}`, {
    credentials: "same-origin",
  });
  if (!res.ok) throw new HttpError(res.status);
  return (await res.json()) as EngineData;
};

let current = fetchEngine;
export const getEngine: EngineClient = (date) => current(date);
export const setEngineClient = (c: EngineClient): void => {
  current = c;
};
export const resetEngineClient = (): void => {
  current = fetchEngine;
};
