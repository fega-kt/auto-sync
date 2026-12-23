<#
  Quét version AI-Delivery mới nhất; repo nào cũ hơn thì nhờ Claude (prompt.md) nâng lên.
  Mỗi repo làm trong git worktree riêng -> không đụng thay đổi đang làm dở của bạn.
  Kết quả: nhánh chore/fan-ai-<ver> đã commit rồi push, mở PR và bật auto-complete (tự merge khi qua policy) nếu có ADO_PAT trong .env.

  Dùng:  .\sync-ai-delivery.ps1            # chạy thật
         .\sync-ai-delivery.ps1 -DryRun    # chỉ báo repo nào cần nâng
         .\sync-ai-delivery.ps1 -Only geleximco
#>
param([switch]$DryRun, [string]$Only)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$here  = Split-Path -Parent $MyInvocation.MyCommand.Path
$cfg   = Get-Content (Join-Path $here 'config.json') -Raw | ConvertFrom-Json
$root = Split-Path -Parent $here          # D:\AI-Agent: mỗi repo nằm ở $root\<tên repo>
$cfg | Add-Member -Force NoteProperty worktreeRoot (Join-Path $here '.work')
$pr = [pscustomobject]@{ enabled = $true; autoMerge = $true; mergeStrategy = 'squash'; deleteSourceBranch = $true }
if ($cfg.pullRequest) { $cfg.pullRequest.PSObject.Properties | ForEach-Object { $pr | Add-Member -Force NoteProperty $_.Name $_.Value } }
$cfg | Add-Member -Force NoteProperty pullRequest $pr
# nạp .env (biến đã có trong môi trường được ưu tiên)
$envFile = Join-Path $here '.env'
if (Test-Path $envFile) { Get-Content $envFile -Encoding utf8 | ForEach-Object {
  if ($_ -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$' -and -not [Environment]::GetEnvironmentVariable($Matches[1])) {
    [Environment]::SetEnvironmentVariable($Matches[1], $Matches[2].Trim('"').Trim("'"), 'Process') } } }
if (-not $cfg.claude) { $cfg | Add-Member -Force NoteProperty claude ([pscustomobject]@{ model = 'sonnet'; maxBudgetUsd = 5 }) }
function Resolve-Repo($item) {
  $url = if ($item -is [string]) { $item } else { $item.url }
  $branch = if ($item -isnot [string] -and $item.branch) { $item.branch } else { $null }
  $name = ($url.TrimEnd('/') -split '/')[-1]
  $dir = Join-Path $root $name
  if (-not (Test-Path (Join-Path $dir '.git'))) { Log "Chưa có $dir -> git clone"; & git clone --quiet $url $dir 2>&1 | Out-Null; if ($LASTEXITCODE -ne 0) { throw "clone $url lỗi" } }
  [pscustomobject]@{ name = $name; dir = $dir; url = $url; branch = $branch }
}
# Kéo code mới nhất: luôn fetch; chỉ fast-forward checkout hiện tại khi đang đúng nhánh cấu hình và cây sạch (không đụng việc đang làm dở)
function Update-Repo($r) {
  Run-Git $r.dir @('fetch', '--quiet', '--prune', 'origin') | Out-Null
  $cur = Run-Git $r.dir @('branch', '--show-current')
  $dirty = (Run-Git $r.dir @('status', '--porcelain', '--untracked-files=no')).Length -gt 0
  if ($cur -ne $r.branch) { Log "$($r.name): checkout đang ở '$cur' (cấu hình '$($r.branch)') -> chỉ fetch, không pull"; return }
  if ($dirty) { Log "$($r.name): có thay đổi chưa commit -> chỉ fetch, không pull"; return }
  try { Run-Git $r.dir @('merge', '--ff-only', '--quiet', "origin/$($r.branch)") | Out-Null; Log "$($r.name): đã pull origin/$($r.branch) mới nhất" }
  catch { Log "$($r.name): không fast-forward được ($($_.Exception.Message)) -> bỏ qua pull" }
}
$logDir = Join-Path $here 'logs'; New-Item -ItemType Directory -Force $logDir | Out-Null
$logFile = Join-Path $logDir ((Get-Date -Format 'yyyy-MM-dd') + '.log')
$stateFile = Join-Path $here 'state.json'

function Mask($t) {
  if ($env:ADO_PAT) { $b = [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes(":$($env:ADO_PAT)")); $t = "$t".Replace($b, '***').Replace($env:ADO_PAT, '***') }
  foreach ($v in 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY') { $x = [Environment]::GetEnvironmentVariable($v); if ($x) { $t = "$t".Replace($x, '***') } }
  "$t"
}
function Log($m) { $m = Mask $m; $l = "[{0}] {1}" -f (Get-Date -Format 'HH:mm:ss'), $m; Write-Host $l; Add-Content $logFile $l -Encoding utf8 }
# --- ADO: push + mở PR + auto-complete. Đăng nhập bằng ADO_PAT (scope: Code read/write, Pull Request threads) ---
function Publish-Branch($r, $branch, $base, $title, $desc) {
  $res = @{ pushed = $false; prId = $null; prUrl = $null; autoMerge = $false; error = $null }
  if (-not $cfg.pullRequest.enabled) { return $res }
  if (-not $env:ADO_PAT) { $res.error = 'thiếu ADO_PAT trong .env -> chưa push/PR'; Log "$($r.name): $($res.error)"; return $res }
  try {
    if ($r.url -notmatch '^(https?://.+?)/([^/]+)/_git/([^/]+?)/?$') { throw "không tách được collection/project/repo từ $($r.url)" }
    $coll = $Matches[1]; $proj = $Matches[2]; $repo = $Matches[3]
    $auth = 'Basic ' + [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes(":$($env:ADO_PAT)"))
    $h = @{ Authorization = $auth }
    $api = "$coll/$proj/_apis/git/repositories/$repo"
    # push
    Run-Git $r.dir @('-c', "http.extraheader=Authorization: $auth", 'push', 'origin', "${branch}:${branch}") | Out-Null
    $res.pushed = $true; Log "$($r.name): đã push $branch"
    # PR đã có chưa
    $q = "$api/pullrequests?searchCriteria.sourceRefName=refs/heads/$branch&searchCriteria.targetRefName=refs/heads/$base&searchCriteria.status=active&api-version=5.0"
    $pr = (Invoke-RestMethod -Uri $q -Headers $h -Method Get).value | Select-Object -First 1
    if (-not $pr) {
      $body = @{ sourceRefName = "refs/heads/$branch"; targetRefName = "refs/heads/$base"; title = $title; description = $desc } | ConvertTo-Json
      $pr = Invoke-RestMethod -Uri "$api/pullrequests?api-version=5.0" -Headers $h -Method Post -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body))
      Log "$($r.name): đã mở PR #$($pr.pullRequestId)"
    } else { Log "$($r.name): PR #$($pr.pullRequestId) đã có" }
    $res.prId = $pr.pullRequestId; $res.prUrl = "$coll/$proj/_git/$repo/pullrequest/$($pr.pullRequestId)"
    # auto-complete: tự merge khi qua hết policy (reviewer / build)
    if ($cfg.pullRequest.autoMerge) {
      $me = (Invoke-RestMethod -Uri "$coll/_apis/connectionData?api-version=5.0-preview" -Headers $h -Method Get).authenticatedUser.id
      $patch = @{ autoCompleteSetBy = @{ id = $me }
        completionOptions = @{ mergeStrategy = $cfg.pullRequest.mergeStrategy; deleteSourceBranch = [bool]$cfg.pullRequest.deleteSourceBranch
          mergeCommitMessage = $title; bypassPolicy = $false } } | ConvertTo-Json -Depth 5
      Invoke-RestMethod -Uri "$api/pullrequests/$($pr.pullRequestId)?api-version=5.0" -Headers $h -Method Patch -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($patch)) | Out-Null
      $res.autoMerge = $true; Log "$($r.name): đã bật auto-complete cho PR #$($pr.pullRequestId)"
    }
  } catch { $res.error = Mask $_.Exception.Message; Log "$($r.name): PUBLISH LỖI $($res.error)" }
  $res
}
function Write-History($rec) {
  $json = $rec | ConvertTo-Json -Depth 4 -Compress
  Add-Content (Join-Path $here 'history.jsonl') $json -Encoding utf8          # luôn có bản local
  try {
    $ErrorActionPreference = 'Continue'
    $o = $json | & node (Join-Path $here 'record-history.mjs') 2>&1 | Out-String
    Log "history -> mongo: $($o.Trim())"
  } catch { Log "history -> mongo LỖI: $($_.Exception.Message)" }
}
function Run-Git($dir, [string[]]$a) {
  $ErrorActionPreference = "Continue"
  $out = & git -C $dir @a 2>&1
  if ($LASTEXITCODE -ne 0) { throw (Mask "git $($a -join ' ') [$dir] -> $out") }
  ($out | Out-String).Trim()
}
function VerOf($s) { [version]($s -replace '^v', '') }

# --- chống chạy chồng ---
$lock = Join-Path $here '.lock'
if (Test-Path $lock) {
  $age = (Get-Date) - (Get-Item $lock).LastWriteTime
  if ($age.TotalHours -lt 3) { Log "Đang có lượt chạy khác (lock $([int]$age.TotalMinutes) phút) -> bỏ qua"; exit 0 }
}
Set-Content $lock $PID
# PowerShell 5.1: đọc state thành hashtable thủ công
$state = @{}
if (Test-Path $stateFile) {
  (Get-Content $stateFile -Raw | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $state[$_.Name] = $_.Value }
}
function SaveState { $state | ConvertTo-Json | Set-Content $stateFile -Encoding utf8 }

try {
  # --- 1. version mới nhất của AI-Delivery ---
  $aidRepo = Resolve-Repo $cfg.aiDelivery; $aid = $aidRepo.dir
  if ($aidRepo.branch) { Update-Repo $aidRepo }
  Run-Git $aid @('fetch', '--tags', '--force', '--quiet', 'origin') | Out-Null
  $latestTag = (Run-Git $aid @('tag', '--list', 'v*')) -split '\r?\n' | ForEach-Object { $_.Trim() } | Where-Object { $_ -match '^v\d+\.\d+\.\d+$' } |
    Sort-Object { VerOf $_ } | Select-Object -Last 1
  if (-not $latestTag) { throw 'Không tìm thấy tag vX.Y.Z nào trong AI-Delivery' }
  $target = $latestTag.TrimStart('v')
  Log "AI-Delivery mới nhất: $latestTag"

  foreach ($url in $cfg.repos) {
    $r = Resolve-Repo $url
    if ($Only -and $r.name -ne $Only) { continue }
    if (-not $r.branch) { Log "$($r.name): config thiếu branch"; continue }
    
    try {
      $manifest = Join-Path $r.dir '.fan-ai\manifest.json'
      # Đọc version đã merge trên nhánh gốc (không phải nhánh đang checkout dở)
      Update-Repo $r
      $base = $r.branch
      $json = Run-Git $r.dir @('show', "origin/${base}:.fan-ai/manifest.json") | ConvertFrom-Json
      $current = $json.version
      if ((VerOf $current) -ge (VerOf $target)) { Log "$($r.name): $current đã mới nhất (origin/$base)"; continue }

      $branch = "chore/fan-ai-$target"
      $key = "$($r.name)@$target"
      # đã có nhánh (local hoặc remote) cho version này -> đã xử lý, chờ người merge
      $has = (Run-Git $r.dir @('branch', '-a', '--list', $branch, "origin/$branch", "remotes/origin/$branch")).Length -gt 0
      if ($has) {
        $st = $state[$key]
        if ($st -and $st.status -eq 'OK' -and -not $st.prId -and $cfg.pullRequest.enabled -and $env:ADO_PAT -and -not $DryRun) {
          $pub = Publish-Branch $r $branch $base "chore(ai): fan-ai $target" "Nâng fan-ai $current → $target (tự động bởi auto-sync).`n`n$($st.note)"
          if ($pub.prId) { $state[$key] = @{ status = 'OK'; at = $st.at; note = $st.note; prId = $pub.prId; prUrl = $pub.prUrl; autoMerge = $pub.autoMerge }; SaveState }
        } else { Log "$($r.name): $current -> $target đã có nhánh $branch, chờ merge" }
        continue
      }
      if ($state[$key] -and $state[$key].status -eq 'NEEDS_HUMAN') { Log "$($r.name): $key cần người xử lý ($($state[$key].note)) -> không thử lại"; continue }
      if ($state[$key] -and $state[$key].tries -ge 3) { Log "$($r.name): $key đã lỗi 3 lần -> dừng"; continue }

      Log "$($r.name): $current -> $target (base origin/$base)"
      if ($DryRun) { continue }

      # --- 2. worktree AI-Delivery đúng tag ---
      $aidWt = Join-Path $cfg.worktreeRoot "AI-Delivery-$latestTag"
      if (-not (Test-Path (Join-Path $aidWt 'bin\fan-ai.mjs'))) {
        if (Test-Path $aidWt) { Remove-Item $aidWt -Recurse -Force }
        try { Run-Git $aid @('worktree', 'unlock', $aidWt) | Out-Null } catch { }
        Run-Git $aid @('worktree', 'prune') | Out-Null
        Run-Git $aid @('worktree', 'add', '--detach', $aidWt, $latestTag) | Out-Null
      }

      # --- 3. worktree dự án ---
      $wt = Join-Path $cfg.worktreeRoot "$($r.name)-$target"
      if (Test-Path $wt) { Run-Git $r.dir @('worktree', 'remove', '--force', $wt) | Out-Null }
      Run-Git $r.dir @('worktree', 'prune') | Out-Null
      Run-Git $r.dir @('worktree', 'add', '-B', $branch, $wt, "origin/$base") | Out-Null

      # --- 4. nhờ Claude nâng ---
      $prompt = (Get-Content (Join-Path $here 'prompt.md') -Raw -Encoding utf8).
        Replace('{{repo}}', $r.name).Replace('{{current}}', $current).Replace('{{target}}', $target).
        Replace('{{branch}}', $branch).Replace('{{base}}', $base).Replace('{{aidDir}}', $aidWt)
      $runLog = Join-Path $logDir ("{0}-{1}-{2}.txt" -f (Get-Date -Format 'yyyyMMdd-HHmm'), $r.name, $target)
      $startedAt = Get-Date
      Push-Location $wt
      try {
        $tools = 'Read,Edit,Write,Glob,Grep,Bash(node:*),Bash(git add:*),Bash(git commit:*),Bash(git status:*),Bash(git diff:*),Bash(git log:*),Bash(ls:*),Bash(cat:*)'
        $out = $prompt | & claude -p --model $cfg.claude.model --max-budget-usd $cfg.claude.maxBudgetUsd `
          --permission-mode acceptEdits --allowedTools $tools --add-dir $aidWt 2>&1 | Tee-Object -FilePath $runLog
      } finally { Pop-Location }
      $res = ($out | Out-String).Trim() -split '\r?\n' | ForEach-Object { $_.Trim() } | Where-Object { $_ -match '^RESULT:' } | Select-Object -Last 1
      $newVer = (Get-Content (Join-Path $wt '.fan-ai\manifest.json') -Raw | ConvertFrom-Json).version
      $dirty = (Run-Git $wt @('status', '--porcelain')).Length -gt 0
      $committed = (Run-Git $wt @('rev-list', '--count', "origin/$base..HEAD")) -gt 0

      if ($res -match '^RESULT: OK' -and $newVer -eq $target -and $committed -and -not $dirty) {
        Log "$($r.name): OK -> $branch | $res"
        $pub = Publish-Branch $r $branch $base "chore(ai): fan-ai $target" "Nâng fan-ai $current → $target (tự động bởi auto-sync).`n`n$res"
        $pushed = $pub.pushed
        Write-History @{ repo = $r.name; url = $r.url; fromVersion = $current; toVersion = $target; status = 'OK'; branch = $branch; baseBranch = $base
          commit = (Run-Git $wt @('rev-parse', 'HEAD')); pushed = $pushed; prId = $pub.prId; prUrl = $pub.prUrl; autoMerge = $pub.autoMerge; publishError = $pub.error; note = "$res"; runLog = $runLog
          startedAt = $startedAt.ToString('o'); finishedAt = (Get-Date).ToString('o'); durationSec = [int]((Get-Date) - $startedAt).TotalSeconds; host = $env:COMPUTERNAME }
        $state[$key] = @{ status = 'OK'; at = (Get-Date -Format s); note = "$res"; prId = $pub.prId; prUrl = $pub.prUrl; autoMerge = $pub.autoMerge }
        Run-Git $r.dir @('worktree', 'remove', '--force', $wt) | Out-Null   # nhánh vẫn còn trong repo
      } else {
        $note = if ($res) { $res } else { "không có RESULT; version=$newVer committed=$committed dirty=$dirty" }
        $isHuman = $res -match 'NEEDS_HUMAN'
        $tries = 1 + [int]($(if ($state[$key]) { $state[$key].tries } else { 0 }))
        Log "$($r.name): THẤT BẠI/CẦN NGƯỜI -> $note (worktree giữ ở $wt, log $runLog)"
        Write-History @{ repo = $r.name; url = $r.url; fromVersion = $current; toVersion = $target; status = $(if ($isHuman) { 'NEEDS_HUMAN' } else { 'FAILED' }); branch = $branch; baseBranch = $base
          commit = $null; pushed = $false; note = "$note"; runLog = $runLog; worktree = $wt
          startedAt = $startedAt.ToString('o'); finishedAt = (Get-Date).ToString('o'); durationSec = [int]((Get-Date) - $startedAt).TotalSeconds; host = $env:COMPUTERNAME }
        $state[$key] = @{ status = $(if ($isHuman) { 'NEEDS_HUMAN' } else { 'FAILED' }); tries = $tries; at = (Get-Date -Format s); note = "$note" }
      }
      SaveState
    } catch { Log "$($r.name): LỖI $($_.Exception.Message)" }
  }
} catch { Log "LỖI CHUNG: $($_.Exception.Message)" }
finally { Remove-Item $lock -Force -ErrorAction SilentlyContinue }
