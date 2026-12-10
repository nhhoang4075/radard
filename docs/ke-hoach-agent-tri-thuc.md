# Kế hoạch: agent hỏi đáp và mô hình tri thức

Ngày 10/12/2026. Nguồn: `radard-thiet-ke.html` (tab Tính năng & Agent, Dữ liệu, Tri thức, Lộ trình) cộng số liệu đo trên DB production hôm nay. Spec gốc vẫn là nguồn sự thật; mọi chỗ khác spec nằm ở mục "Điều chỉnh" và được ghi vào `quyet-dinh.md`.

## 1. Số liệu thật (đo 10/12/2026)

| Số liệu | Giá trị | Ý nghĩa |
|---|---|---|
| Tài liệu / sự kiện | 111.032 / 98.991 | 92% sự kiện chỉ có một tài liệu (91.363 / 98.991), nhiều nhất 48 |
| Lịch sử | từ 28/09/2026 (10 tuần) | đủ để hỏi "tuần trước", "tháng trước" |
| Nguồn | HN 76.698; arXiv 32.131; GitHub 2.203 | |
| Văn bản trung bình | 1.232 ký tự mỗi tài liệu | đủ nhỏ để đọc thẳng, không cần cắt phức tạp |
| Chỉ mục tìm kiếm | chỉ có HNSW trên `events.centroid`; **không có full-text** | agent chưa tìm theo từ khoá được |
| Tóm tắt dùng chung | 393 dòng (`event_summaries`) | chỉ phủ tin đã lên feed; agent phải đọc `doc_text` |
| Ứng viên qua cổng | khoảng 135 sự kiện/ngày | phạm vi trích xuất thực thể hợp lý |
| DB | 1,5 GB | thêm một chỉ mục full-text khoảng 100–200 MB là chấp nhận được |

## 2. Điều chỉnh so với thiết kế gốc (chủ dự án đã cho phép điều chỉnh khi tốt hơn)

| # | Spec nói gì | Điều chỉnh | Vì sao | Đánh đổi |
|---|---|---|---|---|
| 1 | Tìm kết hợp từ khoá + ngữ nghĩa (RRF) | Làm nền tìm kiếm trước hết: thêm cột tsvector sinh tự động + GIN trên `doc_text`; phần vector dùng luôn HNSW của `events.centroid` (đã có), không dựng thêm chỉ mục vector | Không có full-text thì mọi tool của agent mù về từ khoá; 92% sự kiện chỉ một tài liệu nên centroid ≈ vector tài liệu | Không tìm được trong tài liệu thứ hai trở đi của sự kiện nhiều tài liệu bằng vector (chỉ bằng từ khoá). Chấp nhận |
| 2 | 10 tool trong bảng agent harness | Thêm 1 tool đọc `get_feed(since, until, feedback)`: tin đã hiện, 👍/👎 và lý do L của hồ sơ trong phiên | Câu hỏi "cái nào hợp stack của tôi" cần dữ liệu cá nhân; spec chỉ có `remember` (ghi) | Thêm một bề mặt dữ liệu cá nhân; `profile_id` lấy từ phiên, không bao giờ từ tham số model |
| 3 | Không có bảng hội thoại | Thêm `chat_threads`, `chat_messages` theo hồ sơ | Hỏi tiếp cần ngữ cảnh; eval và đo chi phí cần lưu | Thêm hai bảng |
| 4 | Tuần 6–7 làm trọn mô hình tri thức | Chia hai giai đoạn: A = sổ thực thể + alias + mention + nhận diện (có eval 150 cặp); B = quan hệ và thuộc tính từ nguồn chính chủ/kỹ thuật. Chỉ làm B nếu A qua eval và agent cần | Rủi ro lớn nhất của spec là gộp nhầm thực thể; đo A trước khi tốn tiền cho B | Trang thực thể đầy đủ và graph đến muộn hơn |
| 5 | Trích xuất mention cho "tài liệu qua lọc" (~300/ngày) | Chỉ chạy cho sự kiện trong `candidate_pool` (qua cổng, ~135/ngày); backfill 28 ngày (~3.300 sự kiện) | Cổng chủ đề đã thay cho bộ lọc cosine; rẻ hơn | Thực thể của tin ngoài sở thích của bạn không có trong sổ |
| 6 | Eval agent: 30 câu có đáp án | Câu hỏi do Claude soạn từ dữ liệu thật, đáp án tính bằng SQL; chấm bằng máy (trích dẫn phải là id có trong kết quả tool, ngày tháng quy đổi đúng, số liệu khớp SQL), chỉ dùng LLM-judge cho độ đủ ý. Bạn chỉ duyệt danh sách câu hỏi | Rẻ, lặp lại được, không tốn thời gian của bạn | Phạm vi bị giới hạn ở câu hỏi mà SQL trả lời được |
| 7 | Trần chi phí $1/ngày toàn hệ thống | Thêm trần theo hồ sơ cho chat: $0,30/ngày mặc định (chi tiết nhỏ, người làm có thể chỉnh) và tối đa 8 bước tool mỗi câu | Chat là nơi chi phí dễ vượt nhất | Câu hỏi dài có thể bị ngắt |
| 8 | Hạ tầng agent không nhắc bảo mật chi tiết | Mọi SQL của tool chạy trong giao dịch `READ ONLY`, tham số hoá, giới hạn số dòng; nội dung tài liệu bọc thẻ dữ liệu (như đã làm cho L) | Tài liệu cào từ web có thể chứa chỉ thị | Không có |

Giữ nguyên: agent chỉ đọc kho; tool ghi cần xác nhận; số liệu lấy từ SQL; câu không nguồn ghi "suy luận"; Postgres, không dùng graph DB; model `claude-haiku-5.5`.

## 3. Các giai đoạn

| Giai đoạn | Việc | Ai làm | Xong khi |
|---|---|---|---|
| P0 | Bộ 30 câu eval + ontology v1 (mục 5) | Claude (coordinator) | Chủ dự án duyệt danh sách |
| P1 | Nền tìm kiếm (migration tsvector+GIN) và lớp tool: `search`, `get_event`, `timeline`, `trend`, `read_source`, `get_feed` (không có `compare` ở v1) | Sonnet, worktree riêng, DB test riêng | Test từng tool trên dữ liệu cố định qua; eval chạy được từ CLI |
| P2 | Endpoint chat (SSE, AI SDK, trần chi phí, bảng hội thoại) và lệnh `agent eval` | Sonnet, sau P1 | Eval 30 câu có điểm; quyết định Haiku hay Sonnet |
| P3 | Giao diện web chat | Cần chủ dự án: worktree `ui-design-system` đang dở của bạn | Hỏi và nhận câu trả lời có trích dẫn bấm được |
| P4 | Tri thức giai đoạn A: migration sổ thực thể, job trích xuất, nhận diện, backfill, eval 150 cặp | Claude thiết kế schema, Sonnet làm | F1 nhận diện đạt ngưỡng chủ dự án chốt |
| P5 | Nối tool thực thể (`get_entity`, `neighbors`, `mentions`) vào agent; quyết định làm giai đoạn B | | |
| Sau | MCP và `/ask` dùng chung lớp tool (rẻ, vài trăm dòng) | | |

## 4. Rủi ro đã biết
- Haiku có thể trích dẫn sai hoặc quy đổi ngày sai: eval P2 sẽ đo, rồi nâng Sonnet nếu cần.
- Tìm kiếm chỉ trên 92% sự kiện một tài liệu nên kết quả "mỏng" với đề tài ít bài: chấp nhận ở v1.
- Gộp nhầm thực thể (hai model cùng tên): có log gộp/tách hoàn tác được theo spec.
- Web chat bị chặn bởi worktree UI chưa xong: P1, P2, P4 độc lập với giao diện.

## 5. Ontology v1 (lấy từ spec, chủ dự án duyệt)

**Loại thực thể (8):** Organization · Person (chỉ người của công chúng) · Model · Product · Library · Technique · Dataset/Benchmark · (loại sự kiện đi riêng: release, update, deprecation, paper, benchmark_result, funding, acquisition, partnership, incident, people_move).

**Vai trò mention:** chính chủ · kỹ thuật · báo chí · cộng đồng · tổng hợp. Thái độ (ủng hộ/trung lập/hoài nghi) chỉ lưu cho cộng đồng và báo chí.

**Quan hệ v1 (14), lấy các loại spec đã đánh dấu ✓:**

| Nhóm | Quan hệ |
|---|---|
| Phả hệ model | successor_of · variant_of · fine_tuned_from |
| Phả hệ code | depends_on |
| Tổ chức | developed_by · maintained_by · acquired |
| Con người | authored_by |
| Kỹ thuật | implements · introduces · improves_on |
| Đánh giá | evaluated_on (qualifier: điểm, split, ngày) |
| Hệ sinh thái | integrates_with · available_on |

Quan hệ ngoài danh sách lưu với `type = other` kèm `predicate_raw`, theo vòng đời mở có kiểm soát của spec (gom cụm hằng tuần, duyệt khi ≥ 10 cạnh từ ≥ 3 nguồn). Loại quan hệ là dữ liệu trong bảng `relation_types`, không phải enum trong code.
