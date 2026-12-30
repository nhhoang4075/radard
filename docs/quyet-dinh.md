# Nhật ký quyết định của radard

Đây là nơi duy nhất ghi các quyết định thiết kế đã được chủ dự án duyệt. Quy tắc:

- Spec là nguồn sự thật. Code khác spec là lỗi của code. Spec chỉ đổi khi chủ dự án quyết định đổi, và quyết định đó được ghi ở đây kèm lý do.
- Mỗi mục ghi: ngày, quyết định, lý do, bằng chứng, nơi áp dụng trong code, trạng thái.
- Việc lặt vặt (tên trường, mã lỗi, câu chữ, số nhỏ nằm trong thiết kế đã duyệt) do người làm tự quyết, không cần hỏi lại, và ghi vào đây nếu đáng nhớ.
- Việc cần hỏi chủ dự án: đổi thiết kế hoặc công thức, chi tiền ngoài ngân sách đã nói, push hoặc deploy, thao tác ghi lên dữ liệu production.

Mới nhất ở trên cùng.

## 10/12/2026 · Xem và sửa gu chấm điểm trên trang Hồ sơ

Người quyết: chủ dự án (đồng ý trong session giao diện). Thiết kế cũ: trang Hồ sơ không có gu, chỉ đặt bằng lệnh `taste set`.

- Trang Hồ sơ cho **chủ dự án** xem và sửa văn bản gu (`taste_text`), tối đa 8000 ký tự; phần hướng dẫn định dạng ghép sau chỉ cho xem.
- Lưu không gọi model; lượt xếp hạng kế tiếp chấm bằng gu mới.
- Lưu ý: trọng số của L được chọn với bản gu v4, sửa gu thì chất lượng chưa được đo lại.

## 10/12/2026 · Để lại cho lúc mở nhiều người dùng

Người quyết: chủ dự án ("lúc nào làm nhiều người thì xử lý").

- **Trang tìm kiếm:** chỉ chủ dự án được xếp hạng theo ngữ nghĩa, tài khoản khác chỉ tìm theo từ khoá. Lý do: mỗi lượt embed là một lời gọi trả phí và chưa có trần.
- Khi mở nhiều người: thêm trần chi phí hoặc giới hạn số lần gọi theo hồ sơ, rồi bật tìm ngữ nghĩa cho mọi người (`TODO(multi-user)` trong `apps/daemon/src/web/routes/search.ts`).
- Cùng lúc đó xem lại: chat đang chỉ cho chủ dự án (trần ngày theo hồ sơ đã có).

## 10/12/2026 · Duyệt mô hình tri thức (K1–K5)

Người quyết: chủ dự án.

- **K1:** thêm `quantized_from`, `distilled_from` vào quan hệ v1. Trước đó spec để ngoài v1. Lý do: bài về chạy model cục bộ xuất hiện thường xuyên.
- **K2:** `relations` thêm cột `recorded_at`; cạnh bị thay thế thì đóng, không xoá. Spec trước đó chỉ có `valid_from`/`valid_to`.
- **K3:** nhận diện thực thể đạt precision ≥ 0,95 và recall ≥ 0,80 trên 150 cặp tên mới qua giai đoạn A (spec chưa nêu ngưỡng).
- **K4:** hai model gán nhãn trước, chủ dự án xem cặp bất đồng và khoảng 30 cặp đồng ý lấy ngẫu nhiên (spec trước đó: gán tay).
- **K5:** giai đoạn A (thực thể, mention, nhận diện) trước; B (quan hệ, thuộc tính) sau khi A qua eval; chỉ trích xuất cho sự kiện qua cổng.

Đính chính: trang đề xuất ghi spec v1 có 14 loại quan hệ là sai. Spec đánh dấu v1 cả `licensed_under`, `disputes`, `reposts`, `about_topic`; v1 là 18 loại theo spec, cộng hai loại ở K1 thành 20.

## 10/12/2026 · Tên agent hỏi đáp: Sonar

- Chủ dự án đặt tên agent chat là **Sonar** (giao diện ghi "Hỏi Sonar"). Tên sản phẩm vẫn là **radard**.

## 10/12/2026 · Bộ tool của chatbot v1, streaming, giao việc giao diện

- **Bỏ `compare` khỏi v1** (spec có): agent so sánh hai thứ bằng `trend` và `search` hai lần, phần nội dung do model viết; `compare` thêm lại khi có mô hình tri thức, làm bảng thuộc tính của hai thực thể. Lý do: chỉ làm giúp phần đếm, thừa một tool thì model dễ chọn nhầm.
- **Thêm `get_feed(since, until, feedback)`** (spec không có; đặt tên theo kiểu `get_event`, bỏ tiền tố `my_`). Đọc tin đã hiện cho hồ sơ trong phiên, kèm phản hồi và lý do L.
- **Tham số thời gian là ngày ISO** (`since`, `until`), không nhận "30 ngày" hay "tuần này"; ngày hiện tại đưa vào prompt mỗi lượt. `bucket` nhận `day|week|month`.
- **Streaming ngay từ đầu** bằng AI SDK 7 (UI message stream, `useChat` ở client). Hợp đồng API ở `docs/chatbot-api.md`.
- **Giao diện web chat do session `radard-ui` làm**, theo hợp đồng trên; backend do coordinator và sub-agent làm.
- **v1 chỉ dành cho chủ dự án** (middleware owner-only sẵn có); mở cho hồ sơ khác khi trần chi phí theo hồ sơ chạy ổn. Chi tiết nhỏ, coordinator quyết.

## 10/12/2026 · Điều chỉnh so với thiết kế gốc cho agent và tri thức

Chủ dự án yêu cầu "suy nghĩ kỹ và điều chỉnh nếu tốt hơn". Tám điều chỉnh (tìm kiếm full-text trước, tool `my_history`, bảng hội thoại, tri thức chia hai giai đoạn, trích xuất chỉ cho sự kiện qua cổng, eval bằng máy với đáp án từ SQL, trần chi phí chat theo hồ sơ, SQL của tool chỉ đọc) được ghi cùng lý do và đánh đổi ở `docs/ke-hoach-agent-tri-thuc.md` mục 2. Nguyên tắc gốc giữ nguyên.

## 10/12/2026 · Agent hỏi đáp và mô hình tri thức: thứ tự và lựa chọn đầu tiên

- **Thứ tự.** Agent hỏi đáp làm trước, chạy trên dữ liệu đã có (sự kiện, tài liệu, chủ đề); sau đó mô hình tri thức (thực thể, quan hệ); sau đó nối các tool thực thể vào agent.
- **Giao diện đầu tiên: web chat** (chủ dự án chọn, thay cho đề xuất MCP + Telegram `/ask` trước). Cùng một bộ tool dùng chung cho web chat, MCP và `/ask`, nên hai kênh kia thêm sau không phải viết lại lõi. Thiết kế gốc dặn giữ MCP và `/ask` khi phải cắt; điều đó không đổi.
- **Model của agent: claude-haiku-5.5**, đo bằng bộ 30 câu hỏi có đáp án (một nửa tiếng Việt) theo thiết kế gốc. Nếu Haiku trích dẫn sai hoặc quy đổi thời gian sai thì nâng lên Sonnet; việc nâng cấp này người thực hiện tự quyết và ghi lại ở đây.
- **Ontology v1** (8 loại thực thể, khoảng 14 loại quan hệ): Claude soạn từ `radard-thiet-ke.html` tab Tri thức cộng ví dụ thật từ dữ liệu; chủ dự án duyệt trước khi viết migration.
- **Giữ nguyên từ thiết kế gốc:** agent chỉ đọc kho qua tool; tool ghi (watch, brief, ghi nhớ) cần xác nhận; nội dung tài liệu là dữ liệu chứ không phải chỉ thị; mọi con số lấy từ SQL; câu không có nguồn ghi rõ là suy luận.

## 10/12/2026 · Thêm thành phần L (điểm gu do LLM chấm)

- **Quyết định.** Công thức thành `S = N × (0,280·R + 0,156·P + 0,123·C + 0,094·A + 0,020·F + 0,127·U + 0,200·L)`. Tổng bằng 1, mỗi hệ số ≥ 0,02. L = (điểm − 1) / 4, với điểm nguyên 1–5 do Haiku trả về.
- **Thiếu L thì sao.** Tin nào không có L (hồ sơ chưa có gu, LLM lỗi, không có khóa) tính bằng sáu thành phần cũ, chia lại cho (1 − w_L). Không bao giờ bịa một L trung tính. Hồ sơ không có `taste_text` thì không gọi LLM.
- **Gu dùng để chấm.** Bản v4, tiếng Việt, lưu ở `docs/taste-owner-v4.txt` và gán cho hồ sơ bằng lệnh `taste set`. Thang 5 mức (5 = chắc chắn thích, 1 = chắc chắn không thích).
- **Quy tắc đã chốt về nội dung.** Tin rỗng (không nêu được ý tưởng cụ thể) bị chấm thấp. Tin ngắn, chưa chi tiết nhưng tiêu đề nêu ý tưởng cụ thể và độc đáo thì không bị phạt vì ngắn (tối đa 4 nếu nội dung quá mỏng). Nghiên cứu AI không về nền tảng vẫn chấm 4–5 nếu đột phá và độc đáo. Tin kinh doanh hoặc tranh chấp của các lab chấm 2–3 trừ khi có chi tiết kỹ thuật. Công cụ lấp khoảng trống mà agent chưa có (đồng bộ hoặc sao lưu session, nhiều tài khoản) không phải "harness cơ bản".
- **Trọng số chọn thế nào.** Thử w_L ∈ {0; 0,05; …; 0,5} trên 60 tin bạn đã bấm, bằng bỏ-một-ngày. AUC từ 0,63 (không L) lên 0,72–0,75; từ khoảng 0,15–0,25 đường cong phẳng; chọn 0,20. Các trọng số còn lại: bộ học ngày 09/12 nhân 0,8, F kéo lại lên sàn 0,02, R trừ 0,004 cho đủ tổng 1.
- **Bằng chứng và giới hạn.** Haiku 5.5, hai cách diễn đạt prompt, 3.349 sự kiện trong 28 ngày; AUC 0,81 (trung bình hai prompt) so với 0,63 của S. Mẫu nhỏ (46 👍, 14 👎): sai số khoảng ±0,07. Bản gu được viết sau khi đã chấm nên số trên 60 tin gốc có thể lạc quan. Trên 60 tin chưa bấm do chủ dự án duyệt thêm: 17/18 tin LLM chấm cao được 👍, 18/18 tin LLM chấm thấp bị 👎, nhóm hai prompt bất đồng không có tin nào bị 👎. Hai cách diễn đạt chỉ cùng kết luận ở 71% số tin nên điểm dùng là trung bình hai lần chấm khi đo.
- **Kiểm chứng sau khi chạy.** Sau khoảng hai tuần, đo AUC của L trên các tin bạn chấm sau đó. Dưới 0,7 thì xem lại. Chưa dùng nhãn LLM làm dữ liệu cho `weights fit`; nếu dùng sau này thì trọng số thấp hơn nhãn của chủ dự án.
- **Chi phí.** Khoảng 0,03 USD/ngày với một prompt (khoảng 135 ứng viên/ngày). Điểm, lý do, model, phiên bản prompt, chi phí lưu ở bảng `event_llm_scores`; giá trị L dùng tính S lưu ở cột `l` của `candidate_pool` và `feed_items`.
- **Trạng thái.** Đang viết code (nhánh `feat/llm-taste-score`), chưa deploy.

## 10/12/2026 · Cách dùng LLM trong thử nghiệm (quy trình)

- Gọi Haiku qua API (Vercel AI Gateway, khóa của service radard) cho các lượt chấm hàng loạt; tổng khoảng 1,8 USD cho cả đợt thử. Chủ dự án nêu việc nên cân nhắc sub-agent và việc báo chi phí trước: từ nay báo chi phí ước tính trước khi gọi khóa production, và kiểm tra hạn mức gói trước khi giao sub-agent.

## 09/12/2026 · Học trọng số từ phản hồi

- **Sàn áp dụng sau phạt MMR.** Tin chỉ được chọn nếu `S − phạt ≥ sàn` (S thật, không phải khóa đã cộng nhiễu). Lý do: các bản sao của cùng một tin không được lấp danh sách thưa. Mã: `bestByPenalizedScore` trong `packages/core/src/ranking.ts` (commit a73caf2).
- **p_i và p_ij cho cả danh sách web.** Bản ghi học phiên bản 2 tính xác suất mỗi tin (và mỗi cặp) nằm trong bản chụp feed. Telegram chỉ là kênh thông báo. Với ngày cũ ước lượng lại bằng phát lại (`meta.learningReplay`, đánh dấu `estimated`); lệnh `learning backfill`. Mã: `selection-learning.ts`, `learning-backfill.ts`.
- **Ràng buộc trọng số.** Mỗi hệ số ≥ ε = 0,02 và tổng = 1 (giữ thang S để sàn, T và MMR còn đúng). Bật IPW với trần 1/p̂ = 20. Lệnh `weights fit` chọn λ (độ neo về bộ cũ) bằng bỏ-một-ngày.
- **Dùng bộ đã học.** Trọng số mặc định đổi thành R 0,354 / P 0,195 / C 0,154 / A 0,118 / F 0,02 / U 0,159 (λ = 2), dù chưa hơn bộ cũ trên ngày bỏ ra; dữ liệu mới có 47 👍 và khoảng 14 👎. Chủ dự án chọn dùng. Commit 948a253, đã deploy. Bị thay bằng bộ ngày 10/12 ở trên khi L được deploy.

## Feed không phụ thuộc kênh thông báo (30/12/2026)

Thực hiện đúng quyết định 10/11/2026 ("feed web là nguồn chính, Telegram chỉ là kênh thông báo"). Trước đó bản chụp feed chỉ được dựng trong job digest, cho hồ sơ có người nhận Telegram, nên người dùng chỉ có web thấy feed trống.

- **Job `feed` riêng** (hàng đợi `feed_build`, 07:00 VN): dựng bản chụp cho mọi hồ sơ có ít nhất một chủ đề `include` đang bật. Hồ sơ không có chủ đề bị bỏ qua. Mã: `runFeedAll` trong `jobs/feed.ts`, `feedEligibleProfiles` trong `@radard/db`.
- **Digest chạy sau feed**: worker xếp job digest ngay khi job feed kết thúc (kể cả khi vài hồ sơ lỗi). Digest vẫn có lịch 07:30 làm lưới an toàn; nó idempotent nên không gửi trùng. Digest vẫn tự dựng bản chụp nếu thiếu (chạy tay bằng CLI).
- **Lần đầu vào web chưa có bản chụp**: `GET /api/feed` xếp việc dựng cho đúng hồ sơ đó (khoá theo hồ sơ và khung giờ, chặn lặp 15 phút) và trả 404 `no_snapshot` kèm `state`: `building`, `no_topics` hoặc `unavailable`. Giao diện cần hỏi lại sau vài giây khi `building`.
- **Chưa làm lúc đó**: nút "Nối Telegram" (còn lại); giới hạn tốc độ cho `search` và cột hồ sơ trong `llm_calls` đã làm ở mục dưới.

## Giới hạn chi phí cho nhiều người dùng (31/12/2026)

Trước đó chỉ chủ dự án được tìm kiếm ngữ nghĩa và dùng chat vì hai việc này gọi mô hình trả tiền mà không có trần theo người. Khi mở cho người được mời, mỗi lượt gọi cần có trần và cần biết của ai.

- **Cột hồ sơ trong `llm_calls`** (`profile_id`, trống = việc dùng chung như tóm tắt sự kiện, xử lý tài liệu). Ghi qua ngữ cảnh bất đồng bộ `runWithUsageProfile` (`@radard/core`), không đổi chữ ký của nhà cung cấp mô hình. Gắn ở middleware phiên (mọi lượt gọi trong một yêu cầu web), `ensureFeedSnapshot` và `explainForProfile`; phần tóm tắt dùng chung của bản chụp được bỏ gắn để không tính cho ai. Lệnh `usage [--since=7d]` xem chi phí theo hồ sơ.
- **Tìm kiếm**: giới hạn tần suất 30 yêu cầu mỗi phút mỗi hồ sơ (`SEARCH_BURST_PER_MINUTE`, trả 429 kèm `Retry-After`) và 200 lượt tìm ngữ nghĩa mỗi ngày mỗi hồ sơ (`SEARCH_DAILY_LIMIT`, bảng `profile_quota`, đếm nguyên tử theo ngày giờ Việt Nam). Hết lượt thì vẫn trả kết quả theo từ khoá, kèm `semantic: false, limited: true`; chủ dự án không còn được miễn. Không lưu đệm kết quả (hiệu quả thấp, đã bỏ).
- **Chat cho thành viên**: bật mặc định (`CHAT_FOR_MEMBERS=0` để trở lại chỉ chủ dự án), ngân sách mỗi ngày của thành viên 0,3 USD (`CHAT_MEMBER_DAILY_BUDGET_USD`), của chủ dự án 0,5 USD (trước đó 0,3 USD).
- **Trần chung cho mọi hồ sơ cộng lại**: 5 USD mỗi ngày (`USER_DAILY_BUDGET_USD`) cho việc người dùng tự kích hoạt (chat, "Với tôi?", tìm ngữ nghĩa), tính từ `llm_calls` có `profile_id` trừ việc chạy theo lịch cho từng hồ sơ (`taste_score`, `digest_labels` lúc dựng điểm tin 07:00), nên việc mới tính vào trần theo mặc định, để chi phí của một hồ sơ không chặn chat của người khác. Chạm trần thì chat và "Với tôi?" từ chối, tìm kiếm chuyển sang từ khoá. Việc dùng chung không tính vào trần này.
- **Còn lại**: chặn một lượt chat đang chạy theo hồ sơ vẫn nằm trong bộ nhớ (một tiến trình web); nút "Nối Telegram"; cách đăng nhập cho người được mời (chưa chọn).

## Lời mời bằng đường dẫn và mật khẩu (31/12/2026)

Người được mời không cần tài khoản GitHub hay Google. Chủ dự án tạo lời mời trên trang "Người dùng" (hoặc bằng API), gửi đường dẫn `/invite/<token>` cho họ; họ đặt mật khẩu ở lần đầu vào, các lần sau đăng nhập bằng email và mật khẩu.

- **Đường dẫn**: token ngẫu nhiên 256 bit, chỉ lưu SHA-256 (`invites.token_hash`), hiện đúng một lần lúc tạo hoặc tạo lại. Hạn 7 ngày (`INVITE_TTL_HOURS`), dùng một lần. Hết hạn chỉ làm đường dẫn chết; lời mời (quyền đăng ký bằng GitHub/Google) và tài khoản không hết hạn. Mọi lý do hỏng (sai mã, hết hạn, đã dùng, thu hồi) trả cùng một 404.
- **Ràng buộc email**: người nhận phải gõ lại đúng email được mời; trang xem trước chỉ hiện email đã che (`t***@gmail.com`). Gõ sai thì trả 404 như đường dẫn hỏng và không tiêu thụ đường dẫn, nhưng mỗi lần gõ sai được đếm trong DB (`invites.failed_attempts`): sau 5 lần đường dẫn chết cho tới khi chủ dự án tạo lại, nên người có đường dẫn không đoán được email. Có email đúng thì coi email là đã xác minh (chủ dự án đã gõ nó và gửi đường dẫn cho đúng người).
- **Không tự đăng ký**: `emailAndPassword.disableSignUp = true`; tài khoản mật khẩu chỉ được tạo bởi route nhận lời mời, qua adapter nội bộ của Better Auth, nên các hook đăng ký vẫn chạy (lời mời phải còn chưa dùng, tạo hồ sơ trống, đánh dấu đã dùng). Phiên lấy từ chính `signInEmail`. Mật khẩu 10–128 ký tự. Route công khai giới hạn 20 yêu cầu mỗi phút mỗi địa chỉ.
- **Không liên kết ngầm**: `account.accountLinking.disableImplicitLinking = true`, để đăng nhập GitHub/Google không chiếm được (hay bị chiếm bởi) tài khoản đã tạo qua đường dẫn mời có cùng email. Nếu việc dựng tài khoản lỗi giữa chừng, tài khoản dở dang bị xoá và lời mời chỉ được trả về trạng thái chưa dùng khi tài khoản đó còn tồn tại (chủ dự án thu hồi giữa chừng thì không hồi sinh).
- **Phiên đăng nhập 30 ngày**, tự gia hạn mỗi ngày khi dùng (trước đó mặc định 7 ngày), áp dụng cho mọi cách đăng nhập.
- **Thu hồi**: lời mời chưa dùng bị xoá (đường dẫn chết); với người đã vào thì xoá tài khoản (hồ sơ và dữ liệu được giữ, hồ sơ mất liên kết người dùng) và lời mời đã dùng vẫn nằm đó nên họ không đăng ký lại được. Không thu hồi được chủ dự án (`owner_protected`).
- **Quản lý**: `GET/POST /admin/invites`, `POST /admin/invites/:id/link`, `DELETE /admin/invites/:id`, chỉ chủ dự án; mỗi thao tác ghi một dòng log (không có token, không có email).
- **Route công khai thứ hai** (sau `/o/:token`): `/invite/*`, đứng sau `originGuard` và trước middleware phiên; quy tắc `web-routes-rule.test.ts` được sửa để chấp nhận đúng một ngoại lệ này.
- **Đặt lại mật khẩu**: chủ dự án bấm "Đặt lại mật khẩu" ở dòng của thành viên đã vào (`POST /admin/invites/:id/reset`), nhận đường dẫn `/reset/<token>` hiện một lần, hạn 1 giờ. Trang đó gọi endpoint có sẵn của Better Auth (`/auth/reset-password`), dùng một lần, mỗi người chỉ có một đường dẫn còn sống (tạo mới hoặc đặt xong thì các cái khác bị xoá); đặt xong thì mọi phiên cũ của người đó bị đăng xuất (`revokeSessionsOnPasswordReset`). Không áp dụng cho chủ dự án (`owner_protected`) và người chưa vào (`not_used`). Bản ghi token nằm trong bảng `verification` của Better Auth.
- **Chưa làm**: Google/magic link; người dùng tự bấm "Quên mật khẩu" (cần gửi email); thông báo cho người được mời về việc chủ dự án đọc được dữ liệu (chủ dự án quyết định bỏ qua).

## Các quyết định cũ (ghi lại từ comment trong code, chưa đối chiếu với tài liệu gốc)

| Ngày | Quyết định | Nơi áp dụng |
|---|---|---|
| 11/10/2026 | Model LLM mặc định `anthropic/claude-haiku-5.5` | `apps/daemon/src/env.ts` |
| 12/10/2026 | P trung tính 0,3 khi nguồn không có tín hiệu độ nổi | `ranking.ts` |
| 09/11/2026 | N tính theo URL chuẩn hoá (bài HN đăng lại bài arXiv đã gửi không phải tin mới) | `noveltyOf` |
| 10/11/2026 | Công thức S có thêm U, trọng số khởi đầu có tổng 1; K = 30 tin, tối đa 10 tin mỗi nguồn; chọn Gumbel top-k, T = 0,03 | `DEFAULT_RANK_CONFIG` |
| 11/11/2026 | Nút "Với tôi?" trả lời theo hồ sơ cho từng sự kiện | `apps/daemon/src/web/routes/events.ts` |
