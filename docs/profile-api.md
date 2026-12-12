# API trang "Hồ sơ và chủ đề"

Mọi route cần phiên đăng nhập (401, 403 `no_profile`) và chỉ đọc, ghi hồ sơ của phiên; không tham số nào chọn hồ sơ. POST/PUT lạ Origin trả 403. Cùng service với `/profile`, `/topics` trên Telegram (`apps/daemon/src/jobs/profile-service.ts`). Trang không sửa "gu" (`taste_text`): thiết kế không có.

Khoá chủ đề: `l:<id>` (thư viện), `c:<id>` (tự thêm, của chính hồ sơ).

## Route

`GET /api/profile` (không tốn tiền)
```json
{ "description": "…|null", "promptContext": "…",
  "topics": [{ "key": "l:1", "label": "…", "chosen": true }],
  "channels": [{ "channel": "telegram", "connected": true, "enabled": true }],
  "digest": { "hourVn": 7, "maxItems": 7 } }
```
`promptContext` là "bản tiếng Anh radard dùng". Không trả chat id.

`PUT /api/profile/description` `{ "description": "1–4000 ký tự" }` → `{ "description", "promptContext", "rewritten": true }`. Lời người dùng luôn được lưu; nếu không viết lại được bản tiếng Anh thì giữ bản cũ, `rewritten: false`, `reason: "limit_reached" | "unavailable"`.

`POST /api/profile/suggestions` (không body)
```json
{ "suggestionId": "uuid",
  "topics": [{ "key": "l:1", "label": "…", "tier": "preselect|maybe|followed", "checked": true }],
  "newTopics": [{ "key": "n:0", "label": "…", "why": "…" }] }
```

`POST /api/profile/topics/draft` `{ "label": "1–60", "description": "1–1000" }` → `{ "draftId", "label", "description", "embedText" }`. "Thêm chủ đề bằng lời của bạn"; chưa tạo gì.

`PUT /api/profile/topics` (nút Lưu)
```json
{ "on": ["l:1"], "off": ["c:3"], "suggestionId": "uuid", "add": ["n:0"], "drafts": ["uuid"] }
```
Mọi trường đều tuỳ chọn. Chủ đề mới chỉ được tạo ở đây, từ gợi ý hoặc bản nháp máy chủ đang giữ (client không gửi `embedText`). Khoá không nhắc tới giữ nguyên. → `{ "followed": 8, "topics": [...như GET] }`

## Lỗi (`{ "error": … }`)

| Mã | `error` | Khi nào |
|---|---|---|
| 400 | `bad_request` | sai JSON, sai trường, khoá không có trong danh sách của hồ sơ |
| 409 | `no_description` | gợi ý khi chưa có bản mô tả tiếng Anh |
| 409 | `expired` | `suggestionId`, `n:*` hoặc `draftId` không còn (quá 24 giờ, máy chủ khởi động lại, đã lưu); không ghi gì |
| 409 | `duplicate_topic` | bản nháp trùng tên chủ đề đã có |
| 413 | `too_large` | body quá 16 KB |
| 429 | `limit_reached` | hết lượt trong ngày |
| 503 | `suggest_unavailable`, `draft_unavailable` | không có model hoặc gọi model lỗi |
| 500 | `save_failed` | lỗi khi ghi; bấm Lưu lại được |

## Chi phí

Telegram không có trần; web có trần theo hồ sơ, mỗi ngày (giờ Việt Nam): 10 lần viết lại mô tả, 10 lần gợi ý, 10 bản nháp, áp dụng cho cả chủ dự án. Lượt hỏng cũng tính. Embed chủ đề mới bị chặn theo đó (chỉ tạo được từ gợi ý hoặc bản nháp). Bộ đếm, gợi ý và bản nháp nằm trong bộ nhớ tiến trình: khởi động lại thì đếm lại từ đầu.

## Chưa có

Nút nối Telegram (mã một lần, `/start <mã>`, bảng `channel_link_codes`) chưa được làm; trang chỉ xem trạng thái kênh.

## Gu chấm điểm (chỉ chủ dự án)

- `GET /api/profile` thêm `taste` khi phiên là chủ dự án: `{ "text": string ("" nếu chưa có), "instruction": string (phần cố định ghép sau gu), "textChars": 1800 (số ký tự nội dung mỗi tin được chấm), "maxChars": 8000 }`. Phiên khác không có trường này.
- `PUT /api/profile/taste { "text" }`: `200 { "text" }` (đã cắt khoảng trắng); `400 bad_request` khi rỗng; `413 too_large` khi quá 8000 ký tự; `403 forbidden` khi không phải chủ dự án. Không gọi model; lượt xếp hạng kế tiếp chấm bằng gu mới.

