#!/usr/bin/env bash
# Linux/macOS: đăng ký cron chạy `node sync.mjs` mỗi 15 phút. Chạy lại script này để cập nhật.
# Gỡ: crontab -l | grep -v 'auto-sync-job' | crontab -
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
node_bin="$(command -v node)"  || { echo "Không thấy node"; exit 1; }
# cron chỉ nhận PATH, nên token phải đặt trong .env. Chọn giống lib/agent.mjs: chỉ có GEMINI_API_KEY thì agy, còn lại claude
has() { grep -qE "^$1=[[:space:]\"']*[^[:space:]\"'#]" "$here/.env" 2>/dev/null; }
agent=claude
if has GEMINI_API_KEY && ! has CLAUDE_CODE_OAUTH_TOKEN && ! has ANTHROPIC_API_KEY; then agent=agy; fi
command -v "$agent" >/dev/null || { echo "Không thấy $agent (cài và đăng nhập trước, xem readme mục 3)"; exit 1; }
# cron có PATH rất ngắn -> chép PATH hiện tại (có node, claude/agy, git) vào dòng lệnh
line="*/15 * * * * cd '$here' && PATH='$PATH' '$node_bin' sync.mjs >> '$here/logs/cron.log' 2>&1 # auto-sync-job"
mkdir -p "$here/logs"
( crontab -l 2>/dev/null | grep -v 'auto-sync-job' || true; echo "$line" ) | crontab -
echo "Đã cài cron:"; crontab -l | grep 'auto-sync-job'
