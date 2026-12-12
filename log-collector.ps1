param(
    [string]$BaseUrl = "http://127.0.0.1:2333",
    [int]$Keep = 3
)

$ErrorActionPreference = "Continue"
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$LogDir = Join-Path $scriptDir "logs"
$NativeDir = Join-Path $scriptDir ".ydui"
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

# Only one collector at a time (use a PID lock file; command-line matching
# is unreliable because other PowerShell windows may mention this path).
$lockFile = Join-Path $env:TEMP "ydui-log-collector.lock"
if (Test-Path -LiteralPath $lockFile) {
    $oldPidText = Get-Content -LiteralPath $lockFile -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($oldPidText) {
        $oldPid = 0
        [void][int]::TryParse([string]$oldPidText, [ref]$oldPid)
        if ($oldPid -gt 0 -and (Get-Process -Id $oldPid -ErrorAction SilentlyContinue)) { exit }
    }
}
Set-Content -LiteralPath $lockFile -Value $PID -Encoding ASCII

$files = @{}
$startTime = Get-Date
$lastSeen = Get-Date
$everSeen = $false

# Windows PowerShell 5.1 decodes JSON as Latin-1 by default; use WebClient
# with UTF-8 so Chinese titles/statuses in the logs are not mojibake.
$wc = New-Object System.Net.WebClient
$wc.Encoding = [System.Text.Encoding]::UTF8

try {
while ($true) {
    $polled = $false
    try {
        $json = $wc.DownloadString("$BaseUrl/api/tasks")
        $tasks = $json | ConvertFrom-Json
        $polled = $true
        $lastSeen = Get-Date
        $everSeen = $true

        # New ydui.exe writes native .ydui/*.log itself; do not duplicate.
        if (Test-Path -LiteralPath $NativeDir) {
            $recentNative = Get-ChildItem -LiteralPath $NativeDir -Filter "*.log" -ErrorAction SilentlyContinue |
                Where-Object { $_.LastWriteTime -gt (Get-Date).AddMinutes(-2) }
            if ($recentNative) { break }
        }

        if ($tasks) {
            foreach ($prop in $tasks.PSObject.Properties) {
                $id = [string]$prop.Name
                $task = $prop.Value
                if (-not $files.ContainsKey($id)) {
                    # One stable file per task; restarting the collector must
                    # not create a second file for the same download.
                    $files[$id] = Join-Path $LogDir ("{0}.log" -f $id)
                }

                $path = $files[$id]
                $progress = 0
                if ($null -ne $task.progress) {
                    try { $progress = [double]$task.progress } catch { }
                }
                $state = [string]$task.state
                if (-not $state) { $state = [string]$task.status }

                $body = ""
                if ($task.log -is [System.Array]) {
                    $body = ($task.log -join "`r`n")
                } elseif ($null -ne $task.log) {
                    $body = [string]$task.log
                }

                $url = [string]$task.url
                if (-not $url -and $body) {
                    $m = [regex]::Match($body, "Extracting URL:\s*(\S+)")
                    if ($m.Success) { $url = $m.Groups[1].Value }
                }

                $header = @(
                    "# YDUI download log",
                    "# task: $id",
                    "# url: $url",
                    "# state: $state",
                    "# progress: $([Math]::Round($progress, 1))%",
                    "# captured: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')",
                    ""
                ) -join "`r`n"

                Set-Content -LiteralPath $path -Value ($header + "`r`n" + $body) -Encoding UTF8
            }
        }

        # Keep only the newest $Keep log files.
        $all = Get-ChildItem -LiteralPath $LogDir -Filter "*.log" -ErrorAction SilentlyContinue |
            Sort-Object LastWriteTime -Descending
        if ($all.Count -gt $Keep) {
            $all | Select-Object -Skip $Keep | Remove-Item -Force -ErrorAction SilentlyContinue
        }
    } catch {
        if ($everSeen -and ((Get-Date) - $lastSeen).TotalSeconds -gt 30) { break }
        if (-not $everSeen -and ((Get-Date) - $startTime).TotalSeconds -gt 120) { break }
    }
    Start-Sleep -Milliseconds 1000
}
} finally {
    Remove-Item -LiteralPath $lockFile -Force -ErrorAction SilentlyContinue
    if ($wc) { $wc.Dispose() }
}
