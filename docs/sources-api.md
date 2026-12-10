# Sources API (screen 5, docs/radard-thiet-ke.html)

Owners only: no session 401, non-owner 403. Unsafe methods pass the origin check (403 `bad_origin`).

| Route | Result |
|---|---|
| `GET /api/sources` | 200 `{ "sources": [Source], "kinds": ["hn", …] }`, ordered by id |
| `POST /api/sources` | 201 `Source`. Body: `{ kind, name, cadence, config?, enabled? }` |
| `PATCH /api/sources/:id` | 200 `Source`. Body: any of `{ name, cadence, config, enabled }` (`config` replaces the whole object; `kind` is fixed) |
| `POST /api/sources/:id/run` | 202 `{ "jobId": "…" }`: queues the real `fetch` job (also for a disabled source) |

There is no delete: disable instead. The scheduler re-reads `sources` every 5 minutes, so add, edit and disable take effect within that time.

## Source

```json
{
  "id": 1,
  "name": "Hacker News",
  "kind": "hn",
  "cadence": "*/15 * * * *",
  "enabled": true,
  "config": { "backfillHours": 24 },
  "lastRun": {
    "startedAt": "2026-12-10T05:00:00.000Z",
    "finishedAt": "2026-12-10T05:00:02.000Z",
    "status": "ok",
    "nFetched": 30,
    "nNew": 4,
    "error": null,
    "note": null
  },
  "new24h": 214,
  "lastNewAt": "2026-12-10T05:00:01.000Z",
  "notModifiedRatio": null,
  "status": "healthy"
}
```

- `cadence`: 5-field cron, UTC.
- `config`: only the known fields below; adapter state (cursors, ETags) is never returned. `null` for a kind without an adapter.
- `lastRun`: newest `fetch_runs` row, `null` if never run. `status`: `running` `ok` `not_modified` `behind` `error`. `error` is verbatim.
- `new24h`: documents first stored in the last 24 hours.
- `notModifiedRatio`: 0–1, the share of HTTP requests answered 304 by the fetch runs started in the last 24 hours (the window of `new24h`). `null` when those runs recorded no request, including runs from before requests were counted.
- `status`: `error` if the newest finished run failed; else `silent`; else `healthy`. `null` when disabled or never finished a run.
- `silent`: judged against the source's own rhythm. No new document for more than twice the longest gap between new documents in the 90 days before the latest one, and at least 24 hours. Not judged with less than 7 days of history.

## Kinds and config

Every host is fixed in the adapter; no field takes a URL. Unknown fields are rejected. All fields are optional unless marked required. Every kind also takes `vectorJoin` (boolean; `false` merges events by URL only).

| kind | fields |
|---|---|
| `hn` | `backfillHours` 1–168, `tag` `story` `show_hn` `ask_hn`, `maxPerRun` 100–10000 |
| `arxiv` | `categories` (required) 1–20 names such as `cs.CL`, `hep-th`; `lookbackDays` 1–30; `maxPerRun` 200–10000 |
| `github` | `repos` (required) 1–100 `owner/repo`; `perRepo` 1–100 |
| `github_new_repos` | `createdDays` 1–90, `minStars` 1–1000000, `maxRepos` 1–1000 |
| `github_trending` | none |

`name`: 1–120 characters, unique. A new source takes the default role and trust score of its kind.

## Errors

| Code | Body |
|---|---|
| 400 | `{ "error": "bad_request", "field": "config.repos.0", "message": "…" }` (`field`, `message` when known) |
| 404 | `{ "error": "not_found" }` |
| 409 | `{ "error": "name_taken" }` · `{ "error": "already_running" }` (a fetch for this source is queued, waiting to retry, or running) |
| 413 | `{ "error": "too_large" }` (body over 16 KB) |
| 503 | `{ "error": "run_unavailable" }` (no job queue) |
