# auto-sync — tự nâng fan-ai (AI-Delivery) cho các repo

Mỗi 15 phút job quét version mới nhất của AI-Delivery (`package.json` trên nhánh cấu hình trong `cfg_ai_delivery`, không dựa vào tag). Repo nào đang cũ hơn thì nó:
pull code mới nhất → tạo git worktree riêng → nhờ AI (Claude, hoặc `agy`) chạy `fan-ai sync` → commit nhánh `chore/<uuid>/fan-ai-X.Y.Z`
→ push → mở PR → bật auto-complete (tự merge khi qua policy) → ghi lịch sử vào Mongo.

Code là một file Node, [sync.mjs](sync.mjs), chạy được trên **Linux, macOS và Windows**.
Chỉ chạy trên **một máy**: hai máy cùng chạy sẽ nâng trùng và đụng nhau.

## 1. Yêu cầu

| Thứ | Ghi chú |
|---|---|
| Git | `git --version` |
| Node ≥ 22 | `node -v` |
| pnpm 12.16.1 | `corepack enable` (corepack tự dùng đúng bản trong `package.json`), hoặc `npm i -g pnpm@12.16.1` |
| Claude Code (`claude`) | `claude --version`; phải đăng nhập được (xem mục 3) |
| Antigravity CLI (`agy`) | chỉ khi dùng `GEMINI_API_KEY`, thay cho Claude Code (xem mục 3) |
| PAT của ADO | để fetch / push / mở PR (xem mục 3). Máy Linux không cần credential manager |
| Mongo (tuỳ chọn) | ghi lịch sử; không có thì chỉ ghi `history.jsonl` |

Các repo (phulong, geleximco, RFA-V4, AI-Delivery) nằm **cạnh** thư mục `auto-sync`, tức `<thư mục cha>/<tên repo>`; thiếu thì job tự `git clone`.
Thư mục cha đặt ở đâu cũng được (không bắt buộc `/opt`), miễn là user chạy job có quyền ghi. Script lấy vị trí của `sync.mjs` làm gốc, không có đường dẫn cố định nào.

```
~/apps/ai-agent/            <- thư mục cha (ví dụ; Windows: D:\AI-Agent)
├── auto-sync/              <- clone repo này vào đây
├── AI-Delivery/  phulong/  geleximco/  RFA-V4/    <- job tự clone ở lượt chạy đầu
```

Repo đã có sẵn ở chỗ khác thì chép hoặc tạo symlink vào thư mục cha với đúng tên repo.

```bash
cd ~/apps/ai-agent
git clone https://github.com/fega-kt/auto-sync.git auto-sync
cd auto-sync
pnpm install
cp .env.example .env     # rồi điền .env (mục 3); dữ liệu config thêm vào Mongo ở mục 4
```

## 3. Điền `.env` (không commit file này)

Biến đã có sẵn trong môi trường (vd `export ADO_PAT=…`, biến User trên Windows) được ưu tiên hơn `.env`.

| Biến | Bắt buộc | Dùng để |
|---|---|---|
| `ADO_PAT` | Có | PAT của ADO, scope **Code (Read & write)** + **Pull Request Threads (Read & write)**. Tạo ở ADO → User settings → Personal access tokens. Dùng cho `git fetch/clone/push` (qua header, không ghi vào remote URL) và REST API mở PR. Thiếu thì job vẫn nâng và commit local, không push |
| `CLAUDE_CODE_OAUTH_TOKEN` | Máy chưa đăng nhập Claude | chạy `claude setup-token` (cần gói Pro / Max) rồi dán token. Máy đã đăng nhập `claude` sẵn thì để trống |
| `ANTHROPIC_API_KEY` | Không | thay cho token ở trên; tính tiền theo API và được ưu tiên hơn đăng nhập gói |
| `AGY_MODEL` | Không | model cho `agy` (`agy models`); để trống dùng mặc định |
| `GEMINI_API_KEY` | Không | key cho `agy`; chỉ dùng khi không có hai token Claude ở trên |
| `AUTOSYNC_MONGO_URI` | Không | ví dụ `mongodb://localhost:27017`; không đặt thì bỏ qua Mongo |
| `AUTOSYNC_MONGO_DB` / `AUTOSYNC_MONGO_COLLECTION` | Không | mặc định `auto_sync` / `sync_history` |

Token và PAT bị che thành `***` trong log. Nên `chmod 600 .env` trên Linux.

**Linux server (không có giao diện):** lấy token bằng `claude setup-token` trên máy có trình duyệt, rồi dán vào `.env` trên server.
Đây là cách duy nhất cho máy chủ không đăng nhập được Claude.

### Dùng `agy` thay cho Claude

Không có biến chọn AI, job chọn theo token đang có:

| Đang có | Dùng |
|---|---|
| `CLAUDE_CODE_OAUTH_TOKEN` hoặc `ANTHROPIC_API_KEY` | `claude` (kể cả khi có thêm `GEMINI_API_KEY`) |
| chỉ `GEMINI_API_KEY` | `agy` |
| không có gì | `claude` (máy đã đăng nhập sẵn) |

Biến có sẵn trong môi trường cũng được tính. Máy đăng nhập Claude sẵn (không token) mà môi trường có `GEMINI_API_KEY` thì job sẽ dùng `agy`.

1. Cài `agy` theo [hướng dẫn chính thức](https://antigravity.google/docs/install?tab=cli).
2. Đặt `GEMINI_API_KEY` trong `.env`, và `modelProvider: "gemini"` trong `~/.gemini/antigravity-cli/settings.json`. Bỏ trống hai token Claude. Trên Linux / macOS chạy lại `./install-cron.sh`.
3. Chạy thử `node sync.mjs --only <repo>` (chạy thật, sẽ push và mở PR nếu có `ADO_PAT`).

Khác với Claude, cần biết trước:

- **Mọi quyền được tự duyệt** (`--dangerously-skip-permissions`): `agy` chạy được lệnh bất kỳ bằng quyền của user chạy job. Lý do: chạy không người trực thì lệnh chưa được cho phép bị từ chối, và trên Windows quy tắc cho phép phải khớp đúng từng ký tự. Job không truyền `ADO_PAT`, URI Mongo và token Claude vào biến môi trường của `agy`, nhưng đây không phải sandbox (file `.env` vẫn đọc được trên đĩa).
- **Không có trần chi phí** (Claude có 5 USD / repo), chỉ giới hạn 30 phút mỗi repo.
- Commit không có dòng `Co-Authored-By`.

Quay lại Claude: điền token Claude, hoặc xoá `GEMINI_API_KEY`.

## 4. Config (3 bảng trong Mongo)

Config nằm hoàn toàn trong Mongo, database `auto_sync` (đổi bằng `AUTOSYNC_MONGO_DB`). Mỗi lượt quét job **đọc lại cả 3 bảng**, nên sửa dữ liệu thì tối đa 15 phút sau có hiệu lực, không cần deploy.
Tên bảng cố định trong code; job tự tạo bảng nếu chưa có, **dữ liệu bạn tự thêm**.

**Quy ước chung cho cả 3 bảng:**
- `_id` của mọi dòng là **ObjectId** (Mongo tự cấp; NoSQLBooster hiển thị `ObjectId("...")`). `_id` kiểu khác (chuỗi, UUID) bị coi là sai schema. Dòng cũ đang dùng UUID: chạy [scripts/migrate-uuid-to-objectid.js](scripts/migrate-uuid-to-objectid.js) trong NoSQLBooster để đổi.
- **Mọi trường đều bắt buộc**, không có giá trị mặc định ngầm. Trường lạ (vd `note`) được bỏ qua.
- Cả 3 bảng phải có dữ liệu. Thiếu bảng nào thì lượt chạy dừng và ghi `LỖI CHUNG`, không nâng gì.

| Bảng | Số dòng | Schema | Trường |
|---|---|---|---|
| `cfg_ai_delivery` | đúng 1 dòng | [schemas/cfg_ai_delivery.schema.json](schemas/cfg_ai_delivery.schema.json) | `url`, `branch` |
| `cfg_repos` | mỗi repo 1 dòng (ít nhất 1) | [schemas/cfg_repos.schema.json](schemas/cfg_repos.schema.json) | `url`, `branch`, `enabled` |
| `cfg_pull_request` | đúng 1 dòng | [schemas/cfg_pull_request.schema.json](schemas/cfg_pull_request.schema.json) | `enabled`, `autoMerge`, `mergeStrategy`, `deleteSourceBranch` |

Mở file schema để xem từng trường: kiểu, ý nghĩa, ví dụ. Job dùng chính các file này để kiểm tra dữ liệu mỗi lượt quét, nên tài liệu không bao giờ lệch với code.

**Dữ liệu sai xử lý thế nào:**
- Dòng sai trong `cfg_repos` (sai link, thiếu trường, `_id` không phải ObjectId): **bỏ qua repo đó**, ghi cảnh báo nêu rõ trường sai; các repo khác vẫn chạy. Hai dòng trùng `url` thì chỉ dùng dòng đầu.
- Sai trong `cfg_ai_delivery` hoặc `cfg_pull_request`, bảng 1 dòng có nhiều hơn 1 dòng, hoặc không còn repo hợp lệ nào: lượt chạy **dừng**, vì đoán giá trị ở đây có thể mở PR sai.

### Thêm dữ liệu (chạy trong NoSQLBooster, chọn database `auto_sync`)
```js
db.cfg_ai_delivery.insertOne({
  url: "https://ado.sharepoint.vn/Projects/AI-Delivery/_git/AI-Delivery", branch: "main" });

db.cfg_repos.insertMany([
  { url: "https://ado.sharepoint.vn/Projects/phulong/_git/phulong",     branch: "main",   enabled: true },
  { url: "https://ado.sharepoint.vn/Projects/geleximco/_git/geleximco", branch: "main",   enabled: true },
  { url: "https://ado.sharepoint.vn/Projects/RFA-V4/_git/RFA-V4",       branch: "master", enabled: true }
]);

db.cfg_pull_request.insertOne({
  enabled: true, autoMerge: true, mergeStrategy: "squash", deleteSourceBranch: true });
```
Chạy lại các lệnh này sẽ tạo thêm dòng trùng; kiểm tra trước bằng `db.cfg_repos.find()`.

Hoặc dùng script (an toàn khi chạy lại: không tạo dòng trùng, dòng đã có thì giữ nguyên, tự cấp ObjectId, kiểm tra schema trước khi ghi):
```bash
node scripts/insert-config.mjs --dry-run   # chỉ in ra, không ghi
node scripts/insert-config.mjs             # thêm dòng còn thiếu
node scripts/insert-config.mjs --force     # ghi đè các dòng này bằng dữ liệu mẫu
node sync.mjs --show-config                # kiểm tra job đọc được
```

Ý nghĩa các trường `cfg_pull_request`: `autoMerge: true` bật auto-complete (ADO tự merge khi PR qua hết policy, không bỏ qua policy), `false` chỉ mở PR cho người duyệt; `enabled: false` chỉ commit local, không push; `mergeStrategy` là một trong `squash`, `noFastForward`, `rebase`, `rebaseMerge`.
Khi dùng Claude, model và ngân sách là cố định trong code (`sonnet`, 5 USD mỗi repo); `agy` xem mục 3. Mongo URI và token nằm trong `.env`, vì cần có URI mới đọc được config.
Ai ghi được vào 3 bảng này thì điều khiển được job (thêm repo, đổi nhánh gốc, bật auto-merge), nên hãy giới hạn quyền ghi.

## 5. Chạy thử trước khi bật lịch

```bash
node sync.mjs --dry-run          # chỉ báo repo nào cần nâng, không sửa gì
node sync.mjs --only geleximco   # chạy thật cho một repo (tốn tiền Claude, tối đa 5 USD / repo)
```

Kiểm tra: `logs/<ngày>.log` có dòng `AI-Delivery mới nhất: vX.Y.Z` và không có lỗi `ADO` / `clone`.
Chạy thật xong thì mở PR vừa tạo trên ADO xem có đúng không **trước khi** bật lịch.

## 6. Bật lịch chạy mỗi giờ

**Linux / macOS (cron):**
```bash
./install-cron.sh                 # chạy mỗi 15 phút; chạy lại để cập nhật
crontab -l | grep auto-sync-job   # kiểm tra
tail -f logs/cron.log
```
Script chép `PATH` hiện tại vào dòng cron (cron có PATH rất ngắn, nếu không `node` / `claude` không tìm thấy, đặc biệt khi cài bằng nvm).
Chạy `install-cron.sh` **từ shell đã dùng được `node` và `claude`**. Gỡ: `crontab -l | grep -v auto-sync-job | crontab -`.

**Windows (Task Scheduler):**
```powershell
.\install-task.ps1
Get-ScheduledTask 'AI-Delivery auto-sync' | Get-ScheduledTaskInfo   # LastTaskResult 0 = ok
```
Task chạy mỗi 15 phút bằng user đang đăng nhập. Gỡ: `Unregister-ScheduledTask -TaskName 'AI-Delivery auto-sync' -Confirm:$false`.

Lượt chạy chồng nhau tự bị bỏ qua (file `.lock`, quá 3 giờ thì coi là treo).

## 7. Vận hành

| Muốn | Làm |
|---|---|
| Xem job đã làm gì | `logs/<ngày>.log`; chi tiết AI chạy từng repo ở `logs/<ngày>-<giờ>-<repo>-<ver>.txt` |
| Xem lịch sử | collection `auto_sync.sync_history`, hoặc `history.jsonl`. **Mỗi lượt quét ghi một bản ghi cho mỗi repo** (trừ `--dry-run`); các bản ghi cùng một lượt chung `runId` |
| Ý nghĩa `status` | `UP_TO_DATE` đã mới nhất · `OK` / `FAILED` / `NEEDS_HUMAN` vừa nâng (`kind: "sync"`) · `PUBLISHED` đẩy nhánh cũ lên + mở PR · `WAITING_MERGE` có nhánh, chờ merge · `SKIPPED_NEEDS_HUMAN` / `SKIPPED_RETRY_LIMIT` · `ERROR` lỗi lượt quét |
| Nạp lịch sử từ máy khác | chép `history.jsonl` sang, chạy `node sync.mjs --import-history <file>`; bản đã có thì bỏ qua |
| Repo bị `NEEDS_HUMAN` / `FAILED` | đọc `state.json` và log; worktree giữ ở `.work/<repo>-<ver>`. Xử lý xong thì xoá khoá `<repo>@<ver>` trong `state.json`: nếu nhánh `chore/<uuid>/fan-ai-<ver>` chưa lên origin, lượt sau làm lại nhánh và worktree từ `origin/<base>` (commit sửa tay phải push trước, không sẽ mất). Mỗi repo, mỗi version thử tối đa 3 lần: `FAILED` được tự thử lại ở lượt sau (nhánh và worktree cũ bị làm lại từ đầu, trừ khi nhánh đã push lên origin), `NEEDS_HUMAN` thì dừng đến khi xoá khoá |
| Job không đụng việc đang làm dở | luôn làm trong `.work/`; chỉ `pull --ff-only` vào thư mục chính khi đang đúng nhánh và cây sạch |
| Hook dự án sửa file sau commit (vd `docs/ai/brief.md`) | job khôi phục file đó và bắt buộc `fan-ai check` thoát 0 mới coi là thành công |
| Đổi prompt gửi AI | sửa `prompt.md`, không cần cài lại lịch |
| Nâng pnpm | sửa `packageManager` và `engines.pnpm` trong `package.json`, rồi `pnpm install` |

## 8. Lỗi thường gặp

- **`thiếu ADO_PAT … chưa push/PR`**: chưa điền PAT. Nhánh đã commit local; có PAT rồi thì lượt sau tự push và mở PR.
- **`PUBLISH LỖI` 401 / 403**: PAT hết hạn hoặc thiếu scope. **404**: sai đường dẫn project / repo trong bảng `cfg_repos`.
- **Claude báo chưa đăng nhập**: chạy `claude` một lần để đăng nhập, hoặc điền `CLAUDE_CODE_OAUTH_TOKEN`.
- **Cron chạy nhưng không thấy gì / `node: command not found`**: chạy lại `./install-cron.sh` từ shell dùng được `node`, `claude`; xem `logs/cron.log`.
- **`git clone` / `fetch` lỗi**: PAT sai hoặc thiếu quyền đọc repo đó.
- **`history -> mongo LỖI`**: sai URI hoặc Mongo không truy cập được. Không chặn job; bản local vẫn có.
- **`pnpm install` báo engine**: sai bản pnpm hoặc Node (`engine-strict`); dùng đúng bản ở `package.json`.
