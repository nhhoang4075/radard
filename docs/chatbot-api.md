# Hợp đồng API của chatbot (backend ↔ giao diện)

Nguồn thiết kế: `chatbot-hoi-dap.html`. File này là hợp đồng để giao diện (session `radard-ui`) và backend làm song song. Chi tiết nhỏ không có ở đây do backend quyết, nhưng **hình dạng dưới đây không đổi nếu chưa báo bên kia**.

## Xác thực
Cùng phiên đăng nhập và cookie như mọi route `/api/*` (same origin, `sessionMiddleware`). v1 chỉ chủ dự án dùng được (`ownerOnly`); người khác nhận 403. Không có phiên: 401.

## Streaming (AI SDK 7)
`POST /api/chat` trả về **UI message stream** của AI SDK (`createUIMessageStreamResponse`), nên client dùng thẳng `useChat` với `DefaultChatTransport({ api: "/api/chat" })`.

Body: `{ id?: string /* threadId, bỏ trống để tạo hội thoại mới */, messages: ChatMessage[] }`. Server chỉ tin tin nhắn **cuối** của người dùng; lịch sử lấy từ DB theo thread, không tin lịch sử client gửi.

Các part của tin nhắn trợ lý, theo thứ tự có thể xuất hiện:
| Part | Nội dung | Giao diện hiện |
|---|---|---|
| `data-thread` | `{ id: string, title: string }`, gửi đầu stream với hội thoại mới | cập nhật danh sách hội thoại |
| `tool-<tên>` | trạng thái `input-streaming` → `input-available` → `output-available` hoặc `output-error`; có `input` và `output` | chip tool call, bấm mở xem tham số và kết quả |
| `text` | chữ trả lời, stream từng đoạn, có thể chứa `[E<id>]` | markdown; `[E123]` thành liên kết bấm được |
| `data-citations` | `{ items: { eventId: number, title: string, source: string, date: string /* ISO */, nSources: number, url: string }[] }` gửi **sau khi** trả lời xong và đã kiểm trích dẫn | cột nguồn bên phải |
| `data-notice` | `{ kind: "unverified" \| "budget_low", text: string }` | dải cảnh báo nhỏ |

Tên tool (v1): `search`, `get_event`, `timeline`, `trend`, `read_source`, `get_feed`. Kiểu input/output của từng tool xuất từ `packages/core` (`ChatMessage`, `ChatTools`) để giao diện import, không tự viết lại.

Trích dẫn không có trong kết quả tool của lượt đó bị server gỡ khỏi `text` trước khi part cuối gửi đi; nếu có gỡ thì gửi `data-notice` kiểu `unverified`.

## Lỗi
- Trước khi stream: HTTP `401` (chưa đăng nhập), `403` (không phải chủ), `429` với body `{ error: "budget_exceeded", spentUsd, limitUsd, resetsAt }` (hết trần chi phí ngày), `400` (body sai).
- `409` với body `{ "error": "turn_in_progress" }`: mỗi hồ sơ chỉ chạy một lượt hỏi tại một thời điểm; đợi lượt đang chạy xong rồi gửi lại.
- Giữa stream: part `error` chuẩn của AI SDK; giao diện hiện lỗi và cho gửi lại.

## Hội thoại
- `GET /api/chat/threads` → `{ threads: { id, title, updatedAt }[] }`, mới nhất trước.
- `GET /api/chat/threads/:id` → `{ id, title, messages: ChatMessage[] }` (đủ part để dựng lại giao diện, gồm `data-citations`).
- `DELETE /api/chat/threads/:id` → `204`.
- `GET /api/chat/usage` → `{ spentUsd, limitUsd, resetsAt }`, để hiện mức dùng trong ngày.

Hội thoại thuộc về hồ sơ trong phiên; truy cập hội thoại của hồ sơ khác trả `404`.

## Chuẩn bị cho giao diện làm trước khi backend xong
Backend sẽ có `ChatMessage` type và một **chế độ giả** (`CHAT_FAKE=1`, trả stream cố định gồm `data-thread`, một `tool-search`, `text` có `[E1]`, `data-citations`) để giao diện dựng và thử mà không cần model thật.
