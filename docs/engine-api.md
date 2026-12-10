# API trang Luồng xử lý (đề xuất)

`GET /api/engine?date=YYYY-MM-DD` — chỉ chủ dự án (401 chưa đăng nhập, 403 không phải chủ), chỉ đọc, không gọi mô hình. Sai `date`: `400 { "error": "bad_request" }`.

Trang vẽ đường đi của một **bản điểm tin**: cửa sổ 24 giờ kết thúc lúc 07:00 (`Asia/Ho_Chi_Minh`) của ngày `date`. Bỏ trống `date` thì lấy bản mới nhất có `feed_snapshots.status = 'ready'` của hồ sơ đang đăng nhập.

```json
{
  "date": "2026-12-10",
  "period": { "start": "2026-12-09T00:00:00.000Z", "end": "2026-12-10T00:00:00.000Z" },
  "dates": ["2026-12-10", "2026-12-09"],
  "collect": {
    "sources": [
      { "name": "Hacker News", "kind": "hn", "enabled": true, "cadence": "*/15 * * * *",
        "runs": 96, "failedRuns": 0, "fetched": 612, "new": 148,
        "lastRunAt": "2026-12-09T23:45:00.000Z", "lastStatus": "ok", "lastError": null }
    ],
    "linkedPages": { "ok": 39, "blocked": 2, "skipped": 5, "failed": 1 }
  },
  "process": { "documents": 148, "events": 141, "merged": { "url": 3, "vector": 4, "decision": 0 } },
  "rank": {
    "candidates": 141,
    "passedGate": 22,
    "gate": { "inBand": 31, "asked": 31, "passed": 9, "rejected": 22, "fallback": 0 },
    "rejected": { "floor": 7 },
    "selected": 15,
    "feedFloor": 0.59,
    "ms": 2400
  },
  "digest": { "status": "sent", "sentAt": "2026-12-10T00:00:12.000Z", "planned": 7, "sent": 7, "error": null },
  "feedback": { "up": 2, "down": 1 },
  "llm": [{ "task": "digest", "calls": 1, "failed": 0, "inputTokens": 5200, "outputTokens": 900, "costUsd": 0.002 }]
}
```

## Nguồn của từng số

| Trường | Lấy từ |
|---|---|
| `dates` | `period_end` (ngày VN) của các `feed_snapshots` `ready` của hồ sơ, mới nhất trước, tối đa 30 |
| `collect.sources` | `sources` + `fetch_runs` có `started_at` trong cửa sổ. `runs`, `fetched` (tổng `n_fetched`), `new` (tổng `n_new`), `failedRuns` (`status = 'error'`); `last*` là lần chạy cuối trong cửa sổ, không chạy lần nào thì `null` |
| `collect.linkedPages` | đếm `linked_pages.status` theo `fetched_at` trong cửa sổ |
| `process.documents` | `documents.fetched_at` trong cửa sổ |
| `process.events` | số sự kiện khác nhau có ít nhất một tài liệu trong số đó (`event_documents`) |
| `process.merged` | đếm `event_documents.reason` (`url`, `vector`, `decision`) của các tài liệu đó |
| `rank.*` | `feed_snapshots.meta.ranking` (`candidates`, `passedGate`, `rejected`, `decision.counts`, `ms`), `item_count` → `selected`, `feed_floor` → `feedFloor`. `rejected` giữ nguyên khoá lý do như đã lưu. Bản chụp cũ thiếu trường nào thì trường đó `null` |
| `digest` | `digests` có `period_end` trùng cửa sổ, kênh Telegram; `planned` = độ dài `meta.plan.items`, `sent` = số `deliveries` `kind = 'event'`. Chưa có bản gửi thì cả khối là `null` |
| `feedback` | `feedback` gắn với tin của bản chụp này |
| `llm` | `llm_calls` có `at` trong cửa sổ, gộp theo `task`, thêm phút chạy bản chụp và gửi (đến `digests.sent_at`, nếu có) |

`collect` và `llm` là số của cả hệ thống; `rank`, `digest`, `feedback` là của hồ sơ đang đăng nhập.

`error` và `lastError` có thể chứa văn bản từ bên ngoài: cắt còn tối đa 200 ký tự, giao diện hiện dạng chữ thuần. Không trả `recipient`, `meta` thô, cấu hình nguồn hay khoá.

## Bỏ trống so với bản mẫu

Bản mẫu có các ô sau nhưng hệ thống chưa ghi lại số liệu, nên API không trả và trang không hiện:

- Trạng thái "đang chạy" của từng khối (không đọc bảng nội bộ của pg-boss).
- Số tài liệu được trích nội dung, số cặp chấm điểm chủ đề của riêng cửa sổ này.
- Số tin bị loại bởi từng giới hạn khi lý do đó không có trong `ranking.rejected`.
- Thời gian chạy của từng khối (chỉ có `rank.ms`).

Các giá trị cấu hình cố định (ngưỡng gộp, giới hạn số tin, lịch chạy chung) không nằm trong API này.

## Optional fields for the flow diagram (10/12)

All optional; the page leaves a value out when the field is missing or null.

- `rank.taste: { scored: number } | null`: events of the window that got an L score (`event_llm_scores`).
- `rank.signals: { refreshed: number } | null`: events past the topic gate whose signals were refreshed before ranking.
- `knowledge: { enabled: boolean, mentions: number, entities: number } | null`: `enabled` = `KNOWLEDGE_EXTRACT=1`; counts of
  what extraction wrote in the window.

Backend notes: `rank.signals` is always `null` (refreshes are not recorded). `rank.taste.scored` counts the scored events of the digest's candidate pool. `knowledge` counts what was extracted in the 24 hours after the window, because extraction runs after the digest.

