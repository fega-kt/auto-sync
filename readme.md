# auto-sync — tự nâng fan-ai (AI-Delivery) cho các repo

Mỗi 15 phút job quét version mới nhất của AI-Delivery (`package.json` trên nhánh gốc `main`, không dựa vào tag). Repo nào đang cũ hơn thì nó:
pull code mới nhất → tạo git worktree riêng → nhờ Claude chạy `fan-ai sync` → commit nhánh `chore/fan-ai-X.Y.Z`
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
cp .env.example .env     # rồi điền .env (mục 3)
nano config.json         # kiểm tra link ADO và branch (mục 4)
```

## 3. Điền `.env` (không commit file này)

Biến đã có sẵn trong môi trường (vd `export ADO_PAT=…`, biến User trên Windows) được ưu tiên hơn `.env`.

| Biến | Bắt buộc | Dùng để |
|---|---|---|
| `ADO_PAT` | Có | PAT của ADO, scope **Code (Read & write)** + **Pull Request Threads (Read & write)**. Tạo ở ADO → User settings → Personal access tokens. Dùng cho `git fetch/clone/push` (qua header, không ghi vào remote URL) và REST API mở PR. Thiếu thì job vẫn nâng và commit local, không push |
| `CLAUDE_CODE_OAUTH_TOKEN` | Máy chưa đăng nhập Claude | chạy `claude setup-token` (cần gói Pro / Max) rồi dán token. Máy đã đăng nhập `claude` sẵn thì để trống |
| `ANTHROPIC_API_KEY` | Không | thay cho token ở trên; tính tiền theo API và được ưu tiên hơn đăng nhập gói |
| `AUTOSYNC_MONGO_URI` | Không | ví dụ `mongodb://localhost:27017`; không đặt thì bỏ qua Mongo |
| `AUTOSYNC_MONGO_DB` / `AUTOSYNC_MONGO_COLLECTION` | Không | mặc định `auto_sync` / `sync_history` |

Token và PAT bị che thành `***` trong log. Nên `chmod 600 .env` trên Linux.

**Linux server (không có giao diện):** lấy token bằng `claude setup-token` trên máy có trình duyệt, rồi dán vào `.env` trên server.
Đây là cách duy nhất cho máy chủ không đăng nhập được Claude.

## 4. Config (lưu trong Mongo, dự phòng `config.json`)

Job đọc config theo thứ tự: **Mongo** (collection `sync_config`, document `_id: "main"`) → nếu chưa có hoặc Mongo không tới được thì dùng **`config.json`**.
Log mỗi lượt ghi nguồn đang dùng: `[config: mongo]` hoặc `[config: file]`; mỗi bản ghi lịch sử cũng có trường `configSource`.

```json
{
  "aiDelivery": { "url": "…/_git/AI-Delivery", "branch": "main" },
  "repos": [ { "url": "…/_git/phulong", "branch": "main", "enabled": true } ],
  "pullRequest": { "enabled": true, "autoMerge": true, "mergeStrategy": "squash", "deleteSourceBranch": true },
  "claude": { "model": "sonnet", "maxBudgetUsd": 5 }
}
```

- `branch` là nhánh gốc: nhánh nâng cấp tách từ đây và PR trỏ về đây. Thêm repo mới = thêm một phần tử vào `repos`.
- `enabled: false` trên một repo = tạm tắt repo đó, không cần xoá.
- `autoMerge: false` nếu chỉ muốn mở PR để người duyệt. Auto-complete **không bỏ qua policy**, nên PR vẫn phải đủ reviewer / build.
- `pullRequest.enabled: false` để chỉ commit local, không push / PR.

**Chuyển config lên Mongo (làm một lần):**
```bash
node sync.mjs --seed-config            # nạp config.json vào Mongo; có sẵn rồi thì từ chối, thêm --force để ghi đè
node sync.mjs --show-config            # xem config đang dùng và nguồn của nó
```
Sau đó sửa trực tiếp document `sync_config` / `_id: "main"` bằng NoSQLBooster hoặc Atlas; lượt chạy kế tiếp (tối đa 15 phút) dùng bản mới, không cần deploy.
`config.json` vẫn giữ làm bản dự phòng và mẫu; **nó không tự đồng bộ với Mongo**, nên nếu bạn đã chuyển sang Mongo thì sửa ở Mongo.
Muốn ép dùng file (debug): đặt `AUTOSYNC_CONFIG_SOURCE=file`. Tên collection đổi được bằng `AUTOSYNC_MONGO_CONFIG_COLLECTION`.
Config hỏng (thiếu `aiDelivery.url` hoặc `repos`) thì lượt chạy dừng và ghi `LỖI CHUNG`.

Mongo URI và token vẫn nằm trong `.env` (không đưa lên Mongo, vì cần có URI mới đọc được config).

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
| Xem job đã làm gì | `logs/<ngày>.log`; chi tiết Claude từng repo ở `logs/<ngày>-<giờ>-<repo>-<ver>.txt` |
| Xem lịch sử | collection `auto_sync.sync_history`, hoặc `history.jsonl`. **Mỗi lượt quét ghi một bản ghi cho mỗi repo** (trừ `--dry-run`); các bản ghi cùng một lượt chung `runId` |
| Ý nghĩa `status` | `UP_TO_DATE` đã mới nhất · `OK` / `FAILED` / `NEEDS_HUMAN` vừa nâng (`kind: "sync"`) · `PUBLISHED` đẩy nhánh cũ lên + mở PR · `WAITING_MERGE` có nhánh, chờ merge · `SKIPPED_NEEDS_HUMAN` / `SKIPPED_RETRY_LIMIT` · `ERROR` lỗi lượt quét |
| Nạp lịch sử từ máy khác | chép `history.jsonl` sang, chạy `node sync.mjs --import-history <file>`; bản đã có thì bỏ qua |
| Repo bị `NEEDS_HUMAN` / `FAILED` | đọc `state.json` và log; worktree giữ ở `.work/<repo>-<ver>`. Xử lý xong thì xoá khoá `<repo>@<ver>` trong `state.json` (và xoá nhánh `chore/fan-ai-<ver>` + worktree nếu muốn làm lại từ đầu). Mỗi repo, mỗi version thử tối đa 3 lần |
| Job không đụng việc đang làm dở | luôn làm trong `.work/`; chỉ `pull --ff-only` vào thư mục chính khi đang đúng nhánh và cây sạch |
| Hook dự án sửa file sau commit (vd `docs/ai/brief.md`) | job khôi phục file đó và bắt buộc `fan-ai check` thoát 0 mới coi là thành công |
| Đổi prompt gửi Claude | sửa `prompt.md`, không cần cài lại lịch |
| Nâng pnpm | sửa `packageManager` và `engines.pnpm` trong `package.json`, rồi `pnpm install` |

## 8. Lỗi thường gặp

- **`thiếu ADO_PAT … chưa push/PR`**: chưa điền PAT. Nhánh đã commit local; có PAT rồi thì lượt sau tự push và mở PR.
- **`PUBLISH LỖI` 401 / 403**: PAT hết hạn hoặc thiếu scope. **404**: sai đường dẫn project / repo trong `config.json`.
- **Claude báo chưa đăng nhập**: chạy `claude` một lần để đăng nhập, hoặc điền `CLAUDE_CODE_OAUTH_TOKEN`.
- **Cron chạy nhưng không thấy gì / `node: command not found`**: chạy lại `./install-cron.sh` từ shell dùng được `node`, `claude`; xem `logs/cron.log`.
- **`git clone` / `fetch` lỗi**: PAT sai hoặc thiếu quyền đọc repo đó.
- **`history -> mongo LỖI`**: sai URI hoặc Mongo không truy cập được. Không chặn job; bản local vẫn có.
- **`pnpm install` báo engine**: sai bản pnpm hoặc Node (`engine-strict`); dùng đúng bản ở `package.json`.
