@echo off
chcp 65001 >nul
setlocal

rem Always run from the folder that contains ydui.exe.
rem Do NOT modify the system PATH or ask for administrator rights.
cd /d "%~dp0"
set "PATH=%~dp0;%PATH%"

if not exist "%~dp0ydui.exe" (
    echo [ERROR] ydui.exe not found. Put this file next to ydui.exe.
    pause
    exit /b 1
)

if not exist "%~dp0yt-dlp.exe" echo [WARN] yt-dlp.exe not found in this folder; trying PATH.
if not exist "%~dp0ffmpeg.exe" echo [WARN] ffmpeg.exe not found; merging audio/video will fail.
if not exist "%~dp0aria2c.exe" echo [INFO] aria2c.exe not found; Aria2 mode is unavailable.

if not exist "%~dp0downloads" mkdir "%~dp0downloads"

rem Keep the latest 3 download logs. The collector exits by itself when
rem the new ydui.exe writes native .ydui\*.log files.
if exist "%~dp0log-collector.ps1" (
    start "" /b powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0log-collector.ps1"
)

echo Starting YDUI...
start "" http://127.0.0.1:2333
"%~dp0ydui.exe"

endlocal
