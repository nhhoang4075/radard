/** Pure helpers of the sources page: schedule and time wording, status, and the config form. */
import { strings } from "../../lib/strings.vi.ts";
import type { BadgeStatus } from "../../ui/index.ts";
import type { Source } from "./types.ts";

const t = strings.sources;

/** Common cron shapes in words; anything else is shown as written. */
export function cadenceText(cron: string): string {
  const [min = "", hour = "", ...rest] = cron.trim().split(/\s+/);
  if (rest.join(" ") !== "* * *") return cron;
  const everyMin = /^\*\/(\d+)$/.exec(min);
  if (everyMin && hour === "*") return t.every.minutes(Number(everyMin[1]));
  if (!/^\d+$/.test(min)) return cron;
  if (hour === "*") return t.every.hours(1);
  const everyHour = /^\*\/(\d+)$/.exec(hour);
  if (everyHour) return t.every.hours(Number(everyHour[1]));
  return /^\d+$/.test(hour) ? t.every.daily : cron;
}

export function ago(iso: string, now: number = Date.now()): string {
  const minutes = Math.floor((now - Date.parse(iso)) / 60_000);
  if (minutes < 1) return t.ago.now;
  if (minutes < 60) return t.ago.minutes(minutes);
  return minutes < 24 * 60
    ? t.ago.hours(Math.floor(minutes / 60))
    : t.ago.days(Math.floor(minutes / (24 * 60)));
}

export function statusOf(s: Source, now: number = Date.now()): [BadgeStatus, string] {
  if (s.status === "healthy") return ["ok", t.status.healthy];
  if (s.status === "error") return ["bad", t.status.error];
  if (s.status === "silent") {
    if (!s.lastNewAt) return ["warn", t.status.silent];
    const hours = Math.floor((now - Date.parse(s.lastNewAt)) / 3_600_000);
    return [
      "warn",
      hours < 48 ? t.status.silentHours(hours) : t.status.silentDays(Math.floor(hours / 24)),
    ];
  }
  return ["off", s.enabled ? t.status.never : t.status.disabled];
}

/** Share of requests answered 304. These two adapters send no conditional request, so a 0 would mean nothing. */
export const notModifiedText = (s: Source): string =>
  s.notModifiedRatio === null || s.kind === "hn" || s.kind === "arxiv"
    ? "—"
    : `${Math.round(s.notModifiedRatio * 100)}%`;

export const summaryOf = (list: readonly Source[]) => ({
  total: list.length,
  healthy: list.filter((s) => s.status === "healthy").length,
  warnings: list.filter((s) => s.status === "error" || s.status === "silent").length,
});

export type ConfigField = { key: string; type: "number" | "list" | "tag"; required?: boolean };

/** The fields each adapter understands (docs/sources-api.md). Every kind also takes `vectorJoin`. */
export const CONFIG_FIELDS: Record<string, readonly ConfigField[]> = {
  hn: [
    { key: "tag", type: "tag" },
    { key: "backfillHours", type: "number" },
    { key: "maxPerRun", type: "number" },
  ],
  arxiv: [
    { key: "categories", type: "list", required: true },
    { key: "lookbackDays", type: "number" },
    { key: "maxPerRun", type: "number" },
  ],
  github: [
    { key: "repos", type: "list", required: true },
    { key: "perRepo", type: "number" },
  ],
  github_new_repos: [
    { key: "createdDays", type: "number" },
    { key: "minStars", type: "number" },
    { key: "maxRepos", type: "number" },
  ],
  github_trending: [],
};

export const configValues = (config: Source["config"]): Record<string, string> =>
  Object.fromEntries(
    Object.entries(config ?? {})
      .filter(([k]) => k !== "vectorJoin")
      .map(([k, v]) => [k, Array.isArray(v) ? v.join("\n") : String(v)]),
  );

/** The whole config object (a PATCH replaces it): empty fields are left out, so the adapter's default applies. */
export function buildConfig(
  kind: string,
  values: Record<string, string>,
  vectorJoin: boolean,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of CONFIG_FIELDS[kind] ?? []) {
    const raw = (values[f.key] ?? "").trim();
    if (!raw) continue;
    if (f.type === "number") out[f.key] = Number(raw);
    else if (f.type === "list") out[f.key] = raw.split(/[\s,]+/).filter(Boolean);
    else out[f.key] = raw;
  }
  if (!vectorJoin) out.vectorJoin = false;
  return out;
}
