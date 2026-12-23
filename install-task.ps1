# Đăng ký Task Scheduler: chạy sync-ai-delivery.ps1 mỗi 1 giờ (ẩn cửa sổ, chạy khi đã đăng nhập).
# Gỡ: Unregister-ScheduledTask -TaskName 'AI-Delivery auto-sync' -Confirm:$false
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$act = New-ScheduledTaskAction -Execute 'powershell.exe' `
  -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$here\sync-ai-delivery.ps1`"" -WorkingDirectory $here
$trg = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Hours 1)
$set = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 2)
Register-ScheduledTask -TaskName 'AI-Delivery auto-sync' -Action $act -Trigger $trg -Settings $set -Force | Out-Null
Get-ScheduledTask -TaskName 'AI-Delivery auto-sync' | Select-Object TaskName, State
