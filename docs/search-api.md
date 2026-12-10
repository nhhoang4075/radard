# API trang tìm kiếm

`GET /api/search?q=&since=&until=&source=` — mọi phiên đăng nhập (401 nếu chưa). Tìm kết hợp từ khoá và vector, gộp bằng RRF, cùng hàm với tool `search` của chatbot. Chỉ chủ dự án được xếp hạng theo ngữ nghĩa (mỗi lượt embed là một lời gọi trả phí, chưa có trần); phiên khác tìm theo từ khoá.

- `q`: 1–200 ký tự (bắt buộc). `since`, `until`: `YYYY-MM-DD` theo `Asia/Ho_Chi_Minh`, gồm cả hai đầu. `source`: `hn` | `arxiv` | `github`, bỏ trống là mọi nguồn.
- `200 { "hits": [{ "eventId", "title", "date", "source", "nSources", "url", "snippet" }] }`, tối đa 20, theo độ liên quan.
- `400 { "error": "bad_request" }` khi sai tham số hoặc `since` sau `until`.
- `url` chỉ là `http(s)` (khác thì chuỗi rỗng). `snippet` là văn bản lấy từ web: giao diện hiện dạng chữ thuần, không render HTML hay markdown.

Thiết kế có "lọc theo loại" nhưng sự kiện chưa lưu loại, nên chưa có tham số này.
