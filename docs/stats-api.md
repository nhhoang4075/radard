# API dashboard (màn hình 6, docs/radard-thiet-ke.html)

`GET /api/stats?range=7d|30d|8w|quarter` (mặc định `8w`). Chỉ chủ dự án (401/403 như chat); chủ đề theo hồ sơ đang đăng nhập. Sai `range`: 400 `{ "error": "bad_request" }`.
Ngày và tuần theo `Asia/Ho_Chi_Minh`, tuần bắt đầu thứ Hai. `bucket` là `day` với `7d`, còn lại là `week`. Số liệu đọc từ materialized view, làm mới 15 phút một lần.

```json
{
  "range": "8w",
  "bucket": "week",
  "refreshedAt": "2026-12-10T05:00:00.000Z",
  "tiles": {
    "documentsToday": 1038,
    "filteredShare": 0.75,
    "eventsToday": 42,
    "compression": 25.0,
    "alertUpRate30d": null,
    "llmCostTodayUsd": 0.21,
    "llmCapUsd": null
  },
  "buckets": [{ "start": "2026-10-19", "partial": false }],
  "topics": [{ "slug": "agents", "name": "Agent", "counts": [4] }],
  "entities": [{ "id": 12, "name": "MCP", "type": "technique", "counts": [9] }]
}
```

- `filteredShare`: tỉ lệ tài liệu hôm nay không qua cổng (không gọi LLM). `compression`: tài liệu / sự kiện hôm nay. Không tính được thì `null`.
- `alertUpRate30d`: `null` khi chưa có alert. `llmCapUsd`: `null` khi chưa cấu hình trần chung.
- `counts` cùng độ dài và thứ tự với `buckets`; đếm **sự kiện**, không đếm tài liệu. `topics`: tối đa 6 chủ đề nhiều sự kiện nhất trong khoảng; `entities`: tối đa 12.
