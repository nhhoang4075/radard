# Knowledge API (proposal, phase A)

Status: proposed by the web UI; the backend does not exist yet. Source design: `docs/mo-hinh-tri-thuc.html`
(K1-K5 approved on 10/12; K6 is not decided). All routes need a session. Entities are shared by all profiles.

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

## `GET /api/entities/summary`

Totals for the list header: `{ "total": 3036, "official": 410, "temp": 2626, "mentions": 6195, "byType": { "model": 300, "product": 900 } }`. Merged entities are not counted separately; a type with no entity is absent from `byType`.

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
- Phase split (K5): these routes cover phase A only. Relations (phase B, 20 types in v1 including the K1
  additions `quantized_from` and `distilled_from`) have no route yet.

## GET /api/entities/map

Bản đồ 7 ngày gần nhất. `200 { "nodes": [{ "id", "type", "name", "mentions" }], "edges": [{ "a", "b", "stories": ["tiêu đề sự kiện"] }] }`.
Tối đa 60 thực thể (nhiều lần nhắc nhất) và 200 cạnh; `stories` tối đa 20. Cạnh nghĩa là hai thực thể **cùng được nhắc** trong một sự kiện, không phải quan hệ có kiểu (giai đoạn B).
