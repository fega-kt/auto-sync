# Windows: đăng ký Task Scheduler chạy `node sync.mjs` mỗi 15 phút (ẩn cửa sổ, chạy khi đã đăng nhập).
# Gỡ: Unregister-ScheduledTask -TaskName 'AI-Delivery auto-sync' -Confirm:$false
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$node = (Get-Command node -ErrorAction Stop).Source
$act = New-ScheduledTaskAction -Execute $node -Argument "sync.mjs" -WorkingDirectory $here
$trg = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 15)
$set = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 2)
Register-ScheduledTask -TaskName 'AI-Delivery auto-sync' -Action $act -Trigger $trg -Settings $set -Force | Out-Null
Get-ScheduledTask -TaskName 'AI-Delivery auto-sync' | Select-Object TaskName, State
