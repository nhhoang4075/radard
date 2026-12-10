import { useState } from "react";

/** A boolean UI choice remembered in the browser (e.g. a hidden side column). */
export function useStoredFlag(key: string) {
  const [value, setValue] = useState(() => {
    try {
      return localStorage.getItem(key) === "1";
    } catch {
      return false;
    }
  });
  const set = (next: boolean) => {
    setValue(next);
    try {
      localStorage.setItem(key, next ? "1" : "0");
    } catch {
      /* private mode: ignore */
    }
  };
  return [value, set] as const;
}
