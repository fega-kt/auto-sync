Bạn đang chạy tự động (không có người trả lời), nhiệm vụ: nâng dự án **{{repo}}** từ fan-ai **{{current}}** lên **{{target}}**.

Thư mục hiện tại là git worktree sạch của dự án, đang ở nhánh `{{branch}}` (tách từ `origin/{{base}}`). Bạn CHỈ làm việc trong thư mục này.
Bản AI-Delivery version {{target}} (commit {{sha}} trên nhánh gốc) đã được checkout sẵn ở: `{{aidDir}}` (chỉ đọc, không sửa).

Các bước:
1. Đọc `{{aidDir}}/CHANGELOG.md` từ mục {{current}} (không gồm) đến {{target}}. Ghi lại mọi dòng "Dự án:" yêu cầu hành động (khóa cấu hình mới bắt buộc, file phải sửa tay, việc phải làm sau sync).
2. Chạy `node {{aidDir}}/bin/fan-ai.mjs sync --dry-run`, xem sẽ ghi gì. Cảnh báo/lỗi cấu hình thì đọc và xử lý đúng theo `{{aidDir}}/docs\adoption.md`.
3. Chạy `node {{aidDir}}/bin/fan-ai.mjs sync` (không dùng `--force` trừ khi dry-run báo file trùng tên mà diff cho thấy chỉ là tài sản do fan-ai quản lý).
4. Chạy `node {{aidDir}}/bin/fan-ai.mjs check` — phải thoát 0. Nếu CHANGELOG yêu cầu việc sau sync (vd `deps --audit`) mà chạy được an toàn, không cần mạng/PAT, thì chạy.
5. Kiểm tra `.fan-ai/manifest.json` có `"version": "{{target}}"`.
6. `git add -A` rồi `git commit -m "chore(ai): fan-ai {{target}}"` (trên nhánh hiện tại). Cuối message commit thêm dòng trống rồi: `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

Quy tắc cứng:
- KHÔNG đọc `.env*`, không in PAT/token/mật khẩu. KHÔNG `git push`, KHÔNG merge, KHÔNG đổi nhánh, KHÔNG xoá file ngoài những gì `sync` tự xoá.
- KHÔNG sửa tay file do fan-ai quản lý (`check-managed` sẽ fail). Không ký/điền trường Human (GA, GB, GT, CLOSE, G1/G2/G3, PRA, W12).
- Nếu gặp việc cần quyết định của người (khóa cấu hình phải chọn giá trị nghiệp vụ, xung đột không rõ), DỪNG, không commit nửa vời, và báo rõ.

Kết thúc: in ĐÚNG MỘT dòng cuối cùng, một trong hai dạng:
`RESULT: OK | <tóm tắt 1 câu> | <các việc người cần làm thêm, hoặc "none">`
`RESULT: NEEDS_HUMAN | <lý do ngắn>`
