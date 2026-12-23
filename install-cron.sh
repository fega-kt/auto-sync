#!/usr/bin/env bash
# Linux/macOS: đăng ký cron chạy `node sync.mjs` mỗi giờ (phút 7). Chạy lại script này để cập nhật.
# Gỡ: crontab -l | grep -v 'auto-sync-job' | crontab -
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
node_bin="$(command -v node)"  || { echo "Không thấy node"; exit 1; }
command -v claude >/dev/null   || { echo "Không thấy claude (cần cài Claude Code và đăng nhập, hoặc đặt CLAUDE_CODE_OAUTH_TOKEN trong .env)"; exit 1; }
# cron có PATH rất ngắn -> chép PATH hiện tại (có node, claude, git) vào dòng lệnh
line="7 * * * * cd '$here' && PATH='$PATH' '$node_bin' sync.mjs >> '$here/logs/cron.log' 2>&1 # auto-sync-job"
mkdir -p "$here/logs"
( crontab -l 2>/dev/null | grep -v 'auto-sync-job' || true; echo "$line" ) | crontab -
echo "Đã cài cron:"; crontab -l | grep 'auto-sync-job'
