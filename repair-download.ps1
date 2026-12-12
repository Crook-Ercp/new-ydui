param(
    [Parameter(Mandatory = $true, HelpMessage = "Video URL to resume/repair")]
    [string]$Url,

    [string]$DownloadDir = "",
    [string]$Cookies = "",
    [string]$Format = "bv[vcodec^=avc1]+ba[ext=m4a]/bv+ba[ext=m4a]/bv+ba/b[ext=mp4]/b/b"
)

$ErrorActionPreference = "Stop"

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $DownloadDir) { $DownloadDir = Join-Path $scriptDir "downloads" }
if (-not $Cookies) { $Cookies = Join-Path $scriptDir "cookies.txt" }

$ytdlp = Join-Path $scriptDir "yt-dlp.exe"
$ffmpeg = Join-Path $scriptDir "ffmpeg.exe"

if (-not (Test-Path -LiteralPath $ytdlp)) {
    throw "yt-dlp.exe not found next to this script: $ytdlp"
}
if (-not (Test-Path -LiteralPath $DownloadDir)) {
    New-Item -ItemType Directory -Path $DownloadDir | Out-Null
}

$ytArgs = @(
    "--encoding", "utf8",
    "--newline",
    "--no-colors",
    "--merge-output-format", "mp4",
    "--retries", "50",
    "--fragment-retries", "50",
    "--extractor-retries", "10",
    "--retry-sleep", "3",
    "--continue",
    "--concurrent-fragments", "4",
    "-f", $Format,
    "-P", $DownloadDir
)

if (Test-Path -LiteralPath $Cookies) {
    $ytArgs += @("--cookies", $Cookies)
} else {
    Write-Host "[WARN] cookies.txt not found; Bilibili 1080p/high-bitrate audio may fail." -ForegroundColor Yellow
}

$ytArgs += $Url

Write-Host "Running: yt-dlp $($ytArgs -join ' ')" -ForegroundColor Cyan
& $ytdlp @ytArgs
if ($LASTEXITCODE -ne 0) {
    Write-Host "[ERROR] yt-dlp failed with exit code $LASTEXITCODE. The .part file is kept for another retry." -ForegroundColor Red
    exit $LASTEXITCODE
}

$output = Get-ChildItem -LiteralPath $DownloadDir -File |
    Where-Object {
        $_.Extension -in @(".mp4", ".mkv", ".webm", ".mov") -and
        $_.Name -notmatch "\.f\d+\."
    } |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1

if (-not $output) {
    Write-Host "[ERROR] yt-dlp succeeded but no merged media file was found." -ForegroundColor Red
    exit 1
}

Write-Host "Output: $($output.FullName)" -ForegroundColor Green

if (Test-Path -LiteralPath $ffmpeg) {
    # ffmpeg writes its stream info to stderr and exits with code 1 when no
    # output file is given; PowerShell 5.1 turns that into a terminating error
    # when ErrorActionPreference is Stop, so relax it for this probe only.
    $oldEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    $audioLine = & $ffmpeg -hide_banner -i $output.FullName 2>&1 |
        Select-String -Pattern "Audio:" |
        Select-Object -First 1
    $ErrorActionPreference = $oldEap

    if ($audioLine) {
        Write-Host "[OK] Audio stream found: $($audioLine.Line.Trim())" -ForegroundColor Green
    } else {
        Write-Host "[WARN] No audio stream found in the output file." -ForegroundColor Yellow
    }
} else {
    Write-Host "[INFO] ffmpeg.exe not found; skipped audio verification." -ForegroundColor Yellow
}

exit 0
