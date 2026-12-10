# Knowledge API (proposal, phase A)

Status: proposed by the web UI; the backend does not exist yet. Source design: `docs/mo-hinh-tri-thuc.html`
(decisions K1-K6 are not approved yet). All routes need a session. Entities are shared by all profiles.

## Types

- `EntityType`: organization | person | model | product | library | technique | dataset | benchmark
- `role`: official | technical | press | community | aggregator
- `stance`: supportive | neutral | skeptical | null (only for community and press mentions)
- `kind` (event type): release | update | deprecation | paper | benchmark_result | funding | acquisition |
  partnership | incident | people_move | null

## `GET /api/entities?q=&type=&cursor=`

`q` matches the canonical name and aliases, with and without diacritics.

```json
{ "items": [ { "id": 1207, "type": "model", "name": "Nova-7B", "status": "official",
  "firstSeenAt": "2026-12-03T01:00:00Z", "mentionCount": 7, "sourceCount": 6 } ], "nextCursor": null }
```

## `GET /api/entities/:id`

The summary above plus `aliases: string[]` and `events`:

```json
{ "eventId": 1101, "title": "...", "kind": "release", "occurredAt": "...",
  "mentions": [ { "documentId": 1, "role": "community", "stance": "skeptical", "sourceName": "Hacker News",
    "title": "...", "url": "https://...", "quote": "...", "publishedAt": "..." } ] }
```

A merged entity (`merged_into`) returns the target entity. Unknown id: 404.

## Feed and event detail

`GET /api/feed` items and `GET /api/events/:id` gain `entities: [{ "id", "type", "name" }]` (may be empty).
The web app shows nothing when the field is missing.

## Open points

- Page size of `events` for entities with a very long history.
- Language of `title` and `quote`: the design stores derived data in English and displays in the profile language.
- Variants ("merge variants" switch) need `variant_of` relations, so they belong to phase B.
- Assumed from the unapproved decisions: K5 (phase A before B). K1 only appears in the phase B sketch.
