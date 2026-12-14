/*
 * Copyright (c) 2025 cap153 <cap15369@gmail.com>
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * 本文件在原版基础上修复了以下问题：
 *  1. 不再依赖 launch.bat 修改系统 PATH，自动使用程序目录下的 yt-dlp/ffmpeg/aria2c；
 *  2. 强制 --merge-output-format mp4，并优先选择 H.264 + AAC，保证合并后有声音、兼容性好；
 *  3. 增加 --retries/--fragment-retries/--continue，下载中断会自动续传重试（最多 3 轮）；
 *  4. 解析 yt-dlp 的进度输出，失败时把状态明确置为 failed，不再让前端无限轮询；
 *  5. 下载完成后用 ffmpeg 检查输出是否真的有音轨，避免把“无声视频”当成功；
 *  6. 合并后的文件名通过 yt-dlp 的输出/目录扫描确定，不再随便取第一个新文件；
 *  7. 下载日志同时写入 .ydui/<task-id>.log，方便事后排查；
 *  8. 下载列表会标记未合并的 .fxxxxx 临时流文件，不再把它们显示成“下载完成”。
 */

use actix_web::{web, App, HttpResponse, HttpServer, Result, middleware::Logger};
use actix_cors::Cors;
use serde::{Deserialize, Serialize};
use env_logger;
use tokio::process::Command;
use tokio::io::{BufReader, AsyncBufReadExt};
use tokio::sync::RwLock;
use uuid::Uuid;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::fs;
use std::fs::OpenOptions;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Stdio;
#[cfg(windows)]
use std::os::windows::process::CommandExt;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use rust_embed::RustEmbed;
use actix_files;
use serde_json::json;

const PORT: u16 = 2333;
const DOWNLOADS_DIR: &str = "downloads";
const STATE_DIR: &str = ".ydui";
const MAX_ATTEMPTS: u32 = 3;
const RETRY_DELAY_SECS: u64 = 3;
/// 只保留最近 3 次下载的日志文件
const MAX_LOG_FILES: usize = 3;

#[derive(Debug, Clone, Serialize)]
struct DownloadStatus {
    progress: f32,
    /// 稳定状态码，前端据此判断是否结束：queued/downloading/merging/completed/failed
    state: String,
    /// 给用户看的中文状态
    status: String,
    filename: Option<String>,
    url: String,
    error: Option<String>,
    log: Vec<String>,
    /// yt-dlp 自己报告的最终文件路径（用于已下载过/合并完成的情况）
    #[serde(skip)]
    output_hint: Option<String>,
}

impl DownloadStatus {
    fn new(url: String) -> Self {
        Self {
            progress: 0.0,
            state: "queued".to_string(),
            status: "准备下载".to_string(),
            filename: None,
            url,
            error: None,
            log: Vec::new(),
            output_hint: None,
        }
    }

    fn add_log(&mut self, line: String) {
        self.observe(&line);
        println!("[yt-dlp] {}", &line);
        self.log.push(line);
        // 防止极端情况下内存无限增长
        if self.log.len() > 20000 {
            self.log.drain(0..5000);
        }
    }

    /// 从 yt-dlp 的普通输出中提取进度/合并状态/最终文件路径。
    fn observe(&mut self, line: &str) {
        if line.contains("[Merger]") || line.contains("Merging formats into") {
            self.state = "merging".to_string();
            self.status = "合并音视频中".to_string();
            if self.progress < 99.0 {
                self.progress = 99.0;
            }
            if let Some(rest) = line.split("Merging formats into ").nth(1) {
                self.output_hint = Some(rest.trim().trim_matches('"').to_string());
            }
        } else if line.starts_with("[download] ")
            && line.ends_with(" has already been downloaded")
        {
            let path = line
                .trim_start_matches("[download] ")
                .trim_end_matches(" has already been downloaded")
                .trim()
                .to_string();
            self.output_hint = Some(path);
            self.state = "downloading".to_string();
            self.status = "文件已存在，准备合并".to_string();
        } else if line.starts_with("[download] Destination: ")
            || line.starts_with("[ExtractAudio] Destination: ")
        {
            if let Some((_, path)) = line.split_once("Destination: ") {
                self.output_hint = Some(path.trim().to_string());
            }
            self.state = "downloading".to_string();
            self.status = "下载中".to_string();
        } else if let Some(p) = parse_percent(line) {
            if self.state != "merging" {
                self.state = "downloading".to_string();
                self.status = "下载中".to_string();
            }
            if p > self.progress {
                self.progress = p.min(100.0);
            }
        }
    }
}

#[derive(Deserialize, Debug, Clone)]
struct DownloadRequest {
    url: String,
    proxy: Option<String>,
    cookie_text: Option<String>,
    #[serde(default)]
    use_aria2: bool,
    #[serde(default = "default_quality")]
    quality: String,
    custom_args: Option<String>,
}

fn default_quality() -> String {
    "best".to_string()
}

struct AppState {
    downloads: RwLock<HashMap<String, DownloadStatus>>,
    semaphore: tokio::sync::Semaphore,
    base_dir: PathBuf,
    downloads_dir: PathBuf,
}

#[derive(Serialize)]
struct DownloadResponse {
    id: String,
    message: String,
}

#[derive(Serialize)]
struct FileInfo {
    filename: String,
    created_time: u64,
    /// 是否是 yt-dlp 留下的 .fxxxxx 视频/音频临时流（尚未合并）
    incomplete: bool,
}

// ---------------------------------------------------------------------------
// 路径与工具解析
// ---------------------------------------------------------------------------

fn exe_name(name: &str) -> String {
    if cfg!(windows) {
        format!("{}.exe", name)
    } else {
        name.to_string()
    }
}

/// 程序所在目录：Windows 发行版把 yt-dlp.exe/ffmpeg.exe 放在 ydui.exe 旁边。
/// 如果旁边没有这些工具（例如 Docker/Linux 安装），退回当前工作目录。
fn resolve_base_dir() -> PathBuf {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            if dir.join(exe_name("yt-dlp")).is_file() || dir.join("cookies.txt").is_file() {
                return dir.to_path_buf();
            }
        }
    }
    std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
}

fn existing_tool(base: &Path, name: &str) -> Option<PathBuf> {
    let candidate = base.join(exe_name(name));
    if candidate.is_file() {
        Some(candidate)
    } else {
        None
    }
}

/// 优先用程序目录里的工具，找不到再交给 PATH。
fn tool_path(base: &Path, name: &str) -> String {
    existing_tool(base, name)
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_else(|| name.to_string())
}

fn ffmpeg_path(base: &Path) -> PathBuf {
    existing_tool(base, "ffmpeg").unwrap_or_else(|| PathBuf::from("ffmpeg"))
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

// ---------------------------------------------------------------------------
// 下载子进程登记
// 重启服务时要停掉的是「整个后端」：只退出 ydui.exe 会让正在跑的 yt-dlp/aria2c
// 变成没人管的孤儿进程（界面再也看不到它们，文件却还在后台写）。
// 所以这里登记每个子进程的 PID，重启前统一结束掉。
// ---------------------------------------------------------------------------
static CHILD_PIDS: Mutex<Vec<u32>> = Mutex::new(Vec::new());

/// 服务正在重启：下载循环看到它就不再自动续传，避免刚杀掉又拉起新的 yt-dlp。
static SHUTTING_DOWN: AtomicBool = AtomicBool::new(false);

fn track_child(pid: u32) {
    if let Ok(mut pids) = CHILD_PIDS.lock() {
        pids.push(pid);
    }
}

fn untrack_child(pid: u32) {
    if let Ok(mut pids) = CHILD_PIDS.lock() {
        pids.retain(|p| *p != pid);
    }
}

/// 结束单个进程（Windows 下连同它的子进程树一起结束）。
fn kill_pid(pid: u32) {
    let pid_arg = pid.to_string();
    #[cfg(windows)]
    {
        let mut cmd = std::process::Command::new("taskkill");
        // /T 连同孙进程一起结束；CREATE_NO_WINDOW 避免闪黑框
        cmd.args(["/F", "/T", "/PID", &pid_arg]);
        cmd.creation_flags(0x08000000);
        let _ = cmd.status();
    }
    #[cfg(not(windows))]
    {
        let _ = std::process::Command::new("kill")
            .args(["-TERM", &pid_arg])
            .status();
    }
}

/// 结束所有正在运行的下载子进程（含 aria2c 等孙进程），返回被结束的进程数。
fn kill_children() -> usize {
    let pids = match CHILD_PIDS.lock() {
        Ok(pids) => pids.clone(),
        Err(_) => return 0,
    };

    for pid in &pids {
        kill_pid(*pid);
    }

    pids.len()
}

/// 删除 `.ydui` 下除最近 `MAX_LOG_FILES` 份之外的任务日志。
/// 任务开始时和结束后各调用一次；正在写的日志是最新的，不会被删。
fn cleanup_task_logs(base: &Path) {
    let dir = base.join(STATE_DIR);
    let mut logs: Vec<(SystemTime, PathBuf)> = Vec::new();

    if let Ok(entries) = fs::read_dir(&dir) {
        for entry in entries.filter_map(|e| e.ok()) {
            let path = entry.path();
            if path.extension().and_then(|ext| ext.to_str()) != Some("log") {
                continue;
            }
            let modified = entry
                .metadata()
                .ok()
                .and_then(|meta| meta.modified().ok())
                .unwrap_or(UNIX_EPOCH);
            logs.push((modified, path));
        }
    }

    // 最新的排在前面
    logs.sort_by(|a, b| b.0.cmp(&a.0));
    for (_, path) in logs.into_iter().skip(MAX_LOG_FILES) {
        let _ = fs::remove_file(path);
    }
}

/// 解析百分比：从 "[download]  42.3% of ..." 中取出 42.3。
fn parse_percent(line: &str) -> Option<f32> {
    let pct = line.find('%')?;
    let bytes = line.as_bytes();
    let mut start = pct;
    while start > 0 {
        let c = bytes[start - 1];
        if c.is_ascii_digit() || c == b'.' {
            start -= 1;
        } else {
            break;
        }
    }
    if start == pct {
        return None;
    }
    line[start..pct].trim().parse::<f32>().ok()
}

/// 按 shell 习惯拆分自定义参数，保留引号里的空格。
/// 这里不处理反斜杠转义，因为 Windows 路径本身就是反斜杠。
fn split_args(input: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut quote: Option<char> = None;
    for ch in input.chars() {
        match ch {
            '"' | '\'' => {
                if quote == Some(ch) {
                    quote = None;
                } else if quote.is_none() {
                    quote = Some(ch);
                } else {
                    cur.push(ch);
                }
            }
            c if c.is_whitespace() && quote.is_none() => {
                if !cur.is_empty() {
                    out.push(std::mem::take(&mut cur));
                }
            }
            c => cur.push(c),
        }
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

/// 优先 H.264 + AAC + MP4，保证 Windows/手机/电视都能正常播放；
/// 如果站点没有这种组合，再逐级退回。
fn format_selector(quality: &str) -> String {
    let cap = if quality == "best" || quality == "none" {
        String::new()
    } else {
        format!("[height<={}]", quality)
    };
    format!(
        "bv[vcodec^=avc1]{}+ba[ext=m4a]/bv{}+ba[ext=m4a]/bv{}+ba/b[ext=mp4]{}/b{}/b",
        cap, cap, cap, cap, cap
    )
}

/// 判断文件名是不是 yt-dlp 的分离流，例如 "xxx.f100026.mp4" / "xxx.f30280.m4a"。
fn is_stream_file(name: &str) -> bool {
    let bytes = name.as_bytes();
    for i in 0..bytes.len() {
        if bytes[i] == b'.' && i + 1 < bytes.len() && bytes[i + 1] == b'f' {
            let mut j = i + 2;
            while j < bytes.len() && bytes[j].is_ascii_digit() {
                j += 1;
            }
            if j > i + 2 && j < bytes.len() && bytes[j] == b'.' {
                return true;
            }
        }
    }
    false
}

fn is_media_file(name: &str) -> bool {
    let lower = name.to_lowercase();
    [".mp4", ".mkv", ".webm", ".mov", ".flv", ".m4a", ".mp3", ".opus", ".flac", ".wav", ".aac"]
        .iter()
        .any(|ext| lower.ends_with(ext))
}

fn snapshot_files(dir: &Path) -> HashSet<String> {
    fs::read_dir(dir)
        .map(|entries| {
            entries
                .filter_map(|e| e.ok())
                .filter_map(|e| e.file_name().into_string().ok())
                .collect::<HashSet<String>>()
        })
        .unwrap_or_default()
}

// ---------------------------------------------------------------------------
// 浏览器 Cookie：预检数据库是否被浏览器独占锁定
// ---------------------------------------------------------------------------

/// 从自定义参数里解析 `--cookies-from-browser` 的值，例如 "brave" 或 "brave:Default"。
fn browser_cookie_arg(custom_args: Option<&str>) -> Option<String> {
    let args = split_args(custom_args?);
    let mut iter = args.iter();
    while let Some(arg) = iter.next() {
        if arg == "--cookies-from-browser" {
            return iter.next().cloned();
        }
        if let Some(value) = arg.strip_prefix("--cookies-from-browser=") {
            return Some(value.to_string());
        }
    }
    None
}

/// Chromium 系浏览器在 Windows 上的 User Data 目录。
fn chromium_user_data_dir(browser: &str) -> Option<PathBuf> {
    let local = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
    let roaming = std::env::var_os("APPDATA").map(PathBuf::from);
    match browser {
        "brave" => Some(local?.join("BraveSoftware").join("Brave-Browser").join("User Data")),
        "chrome" | "chromium" => Some(local?.join("Google").join("Chrome").join("User Data")),
        "edge" => Some(local?.join("Microsoft").join("Edge").join("User Data")),
        "vivaldi" => Some(local?.join("Vivaldi").join("User Data")),
        "opera" => Some(roaming?.join("Opera Software").join("Opera Stable")),
        _ => None,
    }
}

/// 浏览器给人看/写进提示文案的名字。
fn browser_display_name(browser: &str) -> String {
    match browser {
        "brave" => "Brave".to_string(),
        "chrome" | "chromium" => "Chrome".to_string(),
        "edge" => "Edge".to_string(),
        "vivaldi" => "Vivaldi".to_string(),
        "opera" => "Opera".to_string(),
        "firefox" => "Firefox".to_string(),
        other => other.to_string(),
    }
}

/// 该浏览器在 Windows 上的进程名。
fn browser_image_name(browser: &str) -> Option<&'static str> {
    Some(match browser {
        "brave" => "brave.exe",
        "chrome" | "chromium" => "chrome.exe",
        "edge" => "msedge.exe",
        "vivaldi" => "vivaldi.exe",
        "opera" => "opera.exe",
        _ => return None,
    })
}

/// 收集 Cookie 数据库文件路径，支持 "brave" 与 "brave:Default" 两种写法。
fn browser_cookie_db_paths(browser_arg: &str) -> Vec<PathBuf> {
    let (browser, profile) = match browser_arg.split_once(':') {
        Some((name, profile)) => (name, Some(profile)),
        None => (browser_arg, None),
    };
    let Some(root) = chromium_user_data_dir(browser) else {
        // Firefox 等非 Chromium 浏览器不会独占锁定数据库，不需要预检
        return Vec::new();
    };

    let mut profiles: Vec<String> = Vec::new();
    match profile {
        Some(name) => profiles.push(name.to_string()),
        // Opera 没有配置文件子目录
        None if browser == "opera" => {}
        None => {
            profiles.push("Default".to_string());
            if let Ok(entries) = fs::read_dir(&root) {
                let mut others: Vec<String> = entries
                    .filter_map(|entry| entry.ok())
                    .filter_map(|entry| entry.file_name().into_string().ok())
                    .filter(|name| name != "Default" && !name.starts_with('.'))
                    .collect();
                others.sort();
                profiles.extend(others);
            }
        }
    }

    let dirs: Vec<PathBuf> = if profiles.is_empty() {
        vec![root]
    } else {
        profiles.iter().map(|name| root.join(name)).collect()
    };

    let mut paths = Vec::new();
    for dir in dirs {
        // Chromium 100+ 把 Cookies 放在 Network 子目录，老版本直接在配置文件目录下
        for candidate in [dir.join("Network").join("Cookies"), dir.join("Cookies")] {
            if candidate.is_file() {
                paths.push(candidate);
            }
        }
    }
    paths
}

/// 判断打开文件时的错误是不是「文件被别的进程独占打开」。
fn is_sharing_violation(error: &std::io::Error) -> bool {
    if error.kind() == std::io::ErrorKind::PermissionDenied {
        return true;
    }
    // Windows：ERROR_SHARING_VIOLATION(32) / ERROR_LOCK_VIOLATION(33)
    matches!(error.raw_os_error(), Some(32) | Some(33))
}

/// 返回被浏览器独占锁定的 Cookie 数据库路径；都能读时返回 None。
///
/// 浏览器运行时会把 Cookies 数据库以独占方式打开（防止 Cookie 被其他程序偷走），
/// 这时系统层面的任何读取都会报 sharing violation，yt-dlp 的「复制数据库再解密」也就必然失败。
fn locked_cookie_db(paths: &[PathBuf]) -> Option<PathBuf> {
    for path in paths {
        if let Err(error) = fs::File::open(path) {
            if is_sharing_violation(&error) {
                return Some(path.clone());
            }
        }
    }
    None
}

/// Chromium 127+ 的 App-Bound 加密：Local State 里会出现 app_bound_encrypted_key。
/// 这类 Cookie 只有浏览器自己能解密，yt-dlp 读到也解不开（yt-dlp#10927）。
fn uses_app_bound_encryption(browser_arg: &str) -> bool {
    let browser = browser_arg.split(':').next().unwrap_or(browser_arg);
    let Some(root) = chromium_user_data_dir(browser) else {
        return false;
    };
    let Ok(raw) = fs::read_to_string(root.join("Local State")) else {
        return false;
    };
    let Ok(json) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return false;
    };
    json.get("os_crypt")
        .and_then(|crypt| crypt.get("app_bound_encrypted_key"))
        .is_some()
}

// ---------------------------------------------------------------------------
// yt-dlp 命令
// ---------------------------------------------------------------------------

fn build_yt_dlp_command(
    req: &DownloadRequest,
    base: &Path,
    download_path: &Path,
    cookie_path: &Path,
) -> (Command, Vec<String>) {
    let cmd = Command::new(tool_path(base, "yt-dlp"));
    let mut args: Vec<String> = vec![
        "--encoding".to_string(),
        "utf8".to_string(),
        // 让进度按行输出，后端才能解析百分比
        "--newline".to_string(),
        "--no-colors".to_string(),
    ];

    // YouTube 的 n challenge 需要真实 JS 运行时；官方 exe 已自带 EJS 脚本，
    // 这里把同目录的 node.exe 启用起来即可（Deno 默认就会启用）。
    if existing_tool(base, "node").is_some() {
        args.push("--js-runtimes".to_string());
        args.push("node".to_string());
    }

    // 明确告诉 yt-dlp ffmpeg 在哪里，避免依赖 PATH
    if let Some(ffmpeg) = existing_tool(base, "ffmpeg") {
        args.push("--ffmpeg-location".to_string());
        args.push(ffmpeg.to_string_lossy().into_owned());
    }

    args.extend(
        [
            "--merge-output-format",
            "mp4",
            "--retries",
            "50",
            "--fragment-retries",
            "50",
            "--extractor-retries",
            "10",
            "--retry-sleep",
            "3",
            "--continue",
            "--concurrent-fragments",
            "4",
        ]
        .iter()
        .map(|s| s.to_string()),
    );

    if req.quality != "none" {
        args.push("-f".to_string());
        args.push(format_selector(&req.quality));
    }

    args.push("-P".to_string());
    args.push(download_path.to_string_lossy().into_owned());

    if req.use_aria2 {
        if existing_tool(base, "aria2c").is_some() {
            args.push("--external-downloader".to_string());
            args.push("aria2c".to_string());
            // 16 线程容易触发 B 站 CDN 的限流/403，这里降到 8，并让 aria2 自己重试
            args.push("--external-downloader-args".to_string());
            args.push("aria2c:-x 8 -k 1m --max-tries=20 --retry-wait=3".to_string());
        } else {
            println!("[ydui] 未找到 aria2c，本次改用 yt-dlp 内置下载器");
        }
    }

    // 用户选了「从浏览器读取 Cookie」时不能再带 --cookies，两个一起用 yt-dlp 会直接报错
    let uses_browser_cookies = req
        .custom_args
        .as_deref()
        .map(|args| args.contains("--cookies-from-browser"))
        .unwrap_or(false);

    if cookie_path.is_file() && !uses_browser_cookies {
        args.push("--cookies".to_string());
        args.push(cookie_path.to_string_lossy().into_owned());
    }

    if let Some(proxy) = &req.proxy {
        if !proxy.trim().is_empty() {
            args.push("--proxy".to_string());
            args.push(proxy.trim().to_string());
        }
    }

    if let Some(custom_args) = &req.custom_args {
        args.extend(split_args(custom_args));
    }

    args.push(req.url.trim().to_string());
    (cmd, args)
}

async fn append_task_log(
    data: &web::Data<Arc<AppState>>,
    id: &str,
    base: &Path,
    line: String,
) {
    {
        let mut downloads = data.downloads.write().await;
        if let Some(status) = downloads.get_mut(id) {
            status.add_log(line.clone());
        }
    }

    // 持久化日志，服务重启/进程崩溃后还能查
    let log_path = base.join(STATE_DIR).join(format!("{}.log", id));
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(log_path) {
        let _ = writeln!(file, "{}", line);
    }
}

async fn run_process(
    cmd: &mut Command,
    args: &[String],
    data: &web::Data<Arc<AppState>>,
    id: &str,
    base: &Path,
) -> std::result::Result<std::process::ExitStatus, String> {
    cmd.args(args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    // Windows 下不要弹出黑框；也避免关闭控制台时把子进程一起带走
    #[cfg(windows)]
    {
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }

    // 服务已经在重启流程里了，就不要再拉起新的 yt-dlp
    if SHUTTING_DOWN.load(Ordering::SeqCst) {
        return Err("服务正在重启，已取消本次下载".to_string());
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("无法启动 yt-dlp（请确认 yt-dlp.exe 存在）：{}", e))?;

    // 登记 PID，重启服务时才能把整个后端（含下载子进程）一起停掉
    let child_pid = child.id();
    if let Some(pid) = child_pid {
        track_child(pid);
    }

    // 刚拉起就赶上重启：立刻结束掉，别让它变成没人管的孤儿进程
    if SHUTTING_DOWN.load(Ordering::SeqCst) {
        if let Some(pid) = child_pid {
            kill_pid(pid);
            untrack_child(pid);
        }
        let _ = child.wait().await;
        return Err("服务正在重启，已取消本次下载".to_string());
    }

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "无法捕获 yt-dlp 的 stdout".to_string())?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| "无法捕获 yt-dlp 的 stderr".to_string())?;

    let mut stdout_reader = BufReader::new(stdout).lines();
    let mut stderr_reader = BufReader::new(stderr).lines();

    let data_stdout = data.clone();
    let data_stderr = data.clone();
    let id_stdout = id.to_string();
    let id_stderr = id.to_string();
    let base_stdout = base.to_path_buf();
    let base_stderr = base.to_path_buf();

    let stdout_handle = tokio::spawn(async move {
        while let Ok(Some(line)) = stdout_reader.next_line().await {
            append_task_log(&data_stdout, &id_stdout, &base_stdout, line).await;
        }
    });

    let stderr_handle = tokio::spawn(async move {
        while let Ok(Some(line)) = stderr_reader.next_line().await {
            append_task_log(
                &data_stderr,
                &id_stderr,
                &base_stderr,
                format!("[stderr] {}", line),
            )
            .await;
        }
    });

    let _ = tokio::join!(stdout_handle, stderr_handle);

    let status = child
        .wait()
        .await
        .map_err(|e| format!("等待 yt-dlp 结束失败：{}", e));

    if let Some(pid) = child_pid {
        untrack_child(pid);
    }

    status
}

/// 在下载目录里找本次任务产生的最终文件：
/// - 排除 .part/.ytdl/.aria2/.info.json；
/// - 排除 .f100026 这类分离流；
/// - 只在本次任务开始之后修改过的文件里找；
/// - 优先时间最新、体积最大的媒体文件。
fn find_output(dir: &Path, since: u64, old_files: &HashSet<String>) -> Option<PathBuf> {
    let mut candidates: Vec<(u64, u64, PathBuf)> = Vec::new();
    let entries = fs::read_dir(dir).ok()?;

    for entry in entries.filter_map(|e| e.ok()) {
        let name = match entry.file_name().into_string() {
            Ok(name) => name,
            Err(_) => continue,
        };
        if old_files.contains(&name) {
            continue;
        }
        let lower = name.to_lowercase();
        if lower.ends_with(".part")
            || lower.ends_with(".ytdl")
            || lower.ends_with(".aria2")
            || lower.ends_with(".info.json")
        {
            continue;
        }
        if is_stream_file(&name) || !is_media_file(&name) {
            continue;
        }

        let metadata = match entry.metadata() {
            Ok(metadata) => metadata,
            Err(_) => continue,
        };
        if !metadata.is_file() {
            continue;
        }
        let mtime = metadata
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);
        // FAT/网络盘的时间精度可能只有 2 秒，留一点余量
        if mtime + 2 < since {
            continue;
        }
        candidates.push((mtime, metadata.len(), entry.path()));
    }

    candidates.sort_by(|a, b| b.0.cmp(&a.0).then(b.1.cmp(&a.1)));
    candidates.first().map(|(_, _, path)| path.clone())
}

/// 用 ffmpeg 检查文件里是否存在音轨。
/// 返回 None 表示 ffmpeg 不可用/检查失败，此时不阻塞任务。
async fn has_audio_stream(ffmpeg: &Path, file: &Path) -> Option<bool> {
    let mut cmd = Command::new(ffmpeg);
    cmd.arg("-hide_banner")
        .arg("-i")
        .arg(file)
        .stdout(Stdio::null())
        .stderr(Stdio::piped());

    #[cfg(windows)]
    {
        cmd.creation_flags(0x08000000);
    }

    let output = cmd.output().await.ok()?;
    let text = String::from_utf8_lossy(&output.stderr);
    Some(
        text.lines()
            .any(|line| line.trim_start().starts_with("Stream #") && line.contains("Audio:")),
    )
}

async fn read_output_hint(data: &web::Data<Arc<AppState>>, id: &str) -> Option<String> {
    let downloads = data.downloads.read().await;
    downloads
        .get(id)
        .and_then(|status| status.output_hint.clone())
}

async fn set_failed(data: &web::Data<Arc<AppState>>, id: &str, message: String) {
    let mut downloads = data.downloads.write().await;
    if let Some(status) = downloads.get_mut(id) {
        let line = format!("[ydui] 失败：{}", message);
        // 先写日志（observe 可能会因为错误文本里带 % 而改状态），
        // 最后再强制落到 failed，保证前端一定能结束轮询。
        status.add_log(line);
        status.state = "failed".to_string();
        status.status = "下载失败".to_string();
        status.error = Some(message);
    }
}

async fn run_download(req: DownloadRequest, id: String, data: web::Data<Arc<AppState>>) {
    // 同一时间只跑一个 yt-dlp，避免 B 站/CDN 并发限流
    let _permit = match data.semaphore.acquire().await {
        Ok(permit) => permit,
        Err(_) => return,
    };

    let base = data.base_dir.clone();
    let download_dir = data.downloads_dir.clone();
    let cookie_path = base.join("cookies.txt");
    let ffmpeg = ffmpeg_path(&base);
    let old_files = snapshot_files(&download_dir);
    let started = now_secs();

    // 写一个可读的日志头，方便事后区分任务；随后 cleanup 保证最多 3 份。
    let log_path = base.join(STATE_DIR).join(format!("{}.log", id));
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(&log_path) {
        let _ = writeln!(file, "# task {}", id);
        let _ = writeln!(file, "# url {}", req.url);
        let _ = writeln!(file, "# started {}", started);
    }
    cleanup_task_logs(&base);

    // 浏览器开着时 Cookie 数据库被独占锁定，yt-dlp 一定读不到 Cookie：
    // 这里直接失败并说清原因，别让用户对着「退出码 1」干瞪眼。
    if let Some(browser_arg) = browser_cookie_arg(req.custom_args.as_deref()) {
        let browser = browser_arg.split(':').next().unwrap_or(&browser_arg);
        let display = browser_display_name(browser);

        if uses_app_bound_encryption(&browser_arg) {
            set_failed(
                &data,
                &id,
                format!(
                    "{} 的 Cookie 使用 App-Bound 加密，yt-dlp 无法解密（上游限制）。请改用 Firefox 读取，或用扩展导出 cookies.txt 粘贴到「Cookie 内容」。",
                    display
                ),
            )
            .await;
            cleanup_task_logs(&base);
            return;
        }

        let paths = browser_cookie_db_paths(&browser_arg);
        if locked_cookie_db(&paths).is_some() {
            set_failed(
                &data,
                &id,
                format!(
                    "{} 正在运行，Cookie 数据库被浏览器独占锁定，yt-dlp 读不到登录状态。请完全退出 {} 后再重新下载。",
                    display, display
                ),
            )
            .await;
            cleanup_task_logs(&base);
            return;
        }
    }

    let mut completed = false;
    let mut last_error = String::from("未知错误");

    for attempt in 1..=MAX_ATTEMPTS {
        // 服务正在重启：停止自动续传，别在重启过程中又拉起新的 yt-dlp
        if SHUTTING_DOWN.load(Ordering::SeqCst) {
            last_error = "服务重启，下载已中断（已下载的分片会保留，重新提交同一链接即可续传）".to_string();
            break;
        }

        {
            let mut downloads = data.downloads.write().await;
            if let Some(status) = downloads.get_mut(&id) {
                status.state = "downloading".to_string();
                status.status = if attempt == 1 {
                    "下载中".to_string()
                } else {
                    format!("下载中断，正在自动续传（第 {}/{} 次）", attempt, MAX_ATTEMPTS)
                };
                status.error = None;
            }
        }

        let (mut cmd, args) =
            build_yt_dlp_command(&req, &base, &download_dir, &cookie_path);
        println!("\n执行命令: yt-dlp {}", args.join(" "));

        let outcome = run_process(&mut cmd, &args, &data, &id, &base).await;

        match outcome {
            Ok(exit_status) if exit_status.success() => {
                let hint = read_output_hint(&data, &id).await;
                // 优先使用 yt-dlp 自己报告的最终路径（最准确）；
                // 没有报告时再扫描目录，避免把 .fxxxxx 分离流当成成品。
                let output = hint
                    .as_ref()
                    .map(PathBuf::from)
                    .filter(|path| path.is_file())
                    .or_else(|| find_output(&download_dir, started, &old_files));

                let path = match output {
                    Some(path) => path,
                    None => {
                        last_error = "yt-dlp 已退出，但没有找到合并后的输出文件".to_string();
                        break;
                    }
                };

                match has_audio_stream(&ffmpeg, &path).await {
                    Some(false) => {
                        last_error = format!(
                            "输出文件没有音轨（{}）。通常是音频流下载失败/中断，已保留下载分片，可重试续传",
                            path.file_name()
                                .and_then(|name| name.to_str())
                                .unwrap_or("output")
                        );
                        break;
                    }
                    _ => {
                        let filename = path
                            .file_name()
                            .and_then(|name| name.to_str())
                            .unwrap_or("output")
                            .to_string();
                        let mut downloads = data.downloads.write().await;
                        if let Some(status) = downloads.get_mut(&id) {
                            status.state = "completed".to_string();
                            status.status = "下载完成".to_string();
                            status.progress = 100.0;
                            status.filename = Some(filename);
                            status.error = None;
                        }
                        completed = true;
                        break;
                    }
                }
            }
            Ok(exit_status) => {
                last_error = format!(
                    "yt-dlp 退出码：{}（音频/视频流可能被 CDN 中断）",
                    exit_status.code().unwrap_or(-1)
                );
            }
            Err(error) => {
                last_error = error;
            }
        }

        if attempt < MAX_ATTEMPTS {
            {
                let mut downloads = data.downloads.write().await;
                if let Some(status) = downloads.get_mut(&id) {
                    status.state = "downloading".to_string();
                    status.status = format!(
                        "下载中断，{} 秒后自动续传（{}/{}）",
                        RETRY_DELAY_SECS, attempt, MAX_ATTEMPTS
                    );
                }
            }
            tokio::time::sleep(Duration::from_secs(RETRY_DELAY_SECS)).await;
        }
    }

    if !completed {
        set_failed(&data, &id, last_error).await;
    }

    // 任务结束后再轮转一次，确保最多保留 3 份日志
    cleanup_task_logs(&base);
}

// ---------------------------------------------------------------------------
// HTTP handlers
// ---------------------------------------------------------------------------

async fn get_status(id: web::Path<String>, data: web::Data<Arc<AppState>>) -> Result<HttpResponse> {
    let downloads = data.downloads.read().await;
    Ok(match downloads.get(id.as_str()) {
        Some(status) => HttpResponse::Ok().json(json!({
            "progress": status.progress,
            "state": status.state,
            "status": status.status,
            "filename": status.filename,
            "url": status.url,
            "error": status.error,
            "log": status.log.join("\n")
        })),
        None => HttpResponse::NotFound().finish(),
    })
}

async fn start_download(
    req: web::Json<DownloadRequest>,
    data: web::Data<Arc<AppState>>,
) -> Result<HttpResponse> {
    let req = req.into_inner();

    if req.url.trim().is_empty() {
        return Ok(HttpResponse::BadRequest().json(json!({"error": "URL 不能为空"})));
    }

    let base = data.base_dir.clone();
    tokio::fs::create_dir_all(&data.downloads_dir).await?;
    tokio::fs::create_dir_all(base.join(STATE_DIR)).await?;

    // 只有用户真的提供了 cookie 内容才覆盖，避免清空已有 cookies.txt
    if let Some(cookie_text) = &req.cookie_text {
        if !cookie_text.trim().is_empty() {
            tokio::fs::write(base.join("cookies.txt"), cookie_text).await?;
        }
    }

    let download_id = Uuid::new_v4().to_string();
    {
        let mut downloads = data.downloads.write().await;
        let mut status = DownloadStatus::new(req.url.clone());
        status.status = "排队中".to_string();
        downloads.insert(download_id.clone(), status);
    }

    println!("\n开始下载: {}", req.url);
    let data_clone = data.clone();
    let id_clone = download_id.clone();
    tokio::spawn(async move {
        run_download(req, id_clone, data_clone).await;
    });

    Ok(HttpResponse::Ok().json(DownloadResponse {
        id: download_id,
        message: "下载任务已加入队列".to_string(),
    }))
}

#[derive(RustEmbed)]
#[folder = "static/"]
struct Asset;

async fn handle_static_files(path: web::Path<String>) -> HttpResponse {
    let path = if path.is_empty() { "index.html" } else { &path };

    Asset::get(path)
        .map(|content| {
            HttpResponse::Ok()
                .content_type(mime_guess::from_path(path).first_or_octet_stream().as_ref())
                .body(content.data.to_vec())
        })
        .unwrap_or_else(|| HttpResponse::NotFound().body("404 Not Found"))
}

async fn get_tasks(data: web::Data<Arc<AppState>>) -> Result<HttpResponse> {
    let downloads = data.downloads.read().await;
    Ok(HttpResponse::Ok().json(&*downloads))
}

#[derive(Deserialize)]
struct BrowserCookieQuery {
    browser: Option<String>,
}

#[derive(Deserialize)]
struct CloseBrowserRequest {
    browser: String,
}

/// 预检：浏览器是不是正锁着 Cookie 数据库（锁着时 yt-dlp 必然读不到 Cookie）。
async fn browser_cookies(query: web::Query<BrowserCookieQuery>) -> Result<HttpResponse> {
    let browser_arg = query
        .browser
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("brave")
        .to_string();
    let browser = browser_arg
        .split(':')
        .next()
        .unwrap_or(&browser_arg)
        .to_string();
    let paths = browser_cookie_db_paths(&browser_arg);
    let locked = locked_cookie_db(&paths);

    Ok(HttpResponse::Ok().json(json!({
        "browser": browser,
        "display": browser_display_name(&browser),
        "supported": !paths.is_empty(),
        "locked": locked.is_some(),
        "path": locked.map(|path| path.to_string_lossy().into_owned()),
        "app_bound": uses_app_bound_encryption(&browser_arg),
    })))
}

/// 结束某浏览器的所有进程；force=false 时相当于点窗口的关闭按钮。
fn taskkill_image(image: &str, force: bool) {
    let mut cmd = std::process::Command::new("taskkill");
    if force {
        cmd.arg("/F");
    }
    let _ = cmd
        .args(["/IM", image])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
}

/// 关闭浏览器，等它把 Cookie 数据库的独占锁释放掉。
async fn close_browser(req: web::Json<CloseBrowserRequest>) -> Result<HttpResponse> {
    let browser_arg = req.browser.trim().to_string();
    let browser = browser_arg
        .split(':')
        .next()
        .unwrap_or(&browser_arg)
        .to_string();
    let display = browser_display_name(&browser);

    let Some(image) = browser_image_name(&browser) else {
        return Ok(HttpResponse::Ok().json(json!({
            "ok": false,
            "locked": true,
            "browser": browser,
            "error": format!("暂不支持自动关闭 {}", display),
        })));
    };

    let paths = browser_cookie_db_paths(&browser_arg);

    // 先温和关闭（相当于点窗口的关闭按钮，下次启动还能恢复标签页）
    taskkill_image(image, false);
    for _ in 0..16 {
        tokio::time::sleep(Duration::from_millis(500)).await;
        if locked_cookie_db(&paths).is_none() {
            return Ok(HttpResponse::Ok().json(json!({
                "ok": true,
                "locked": false,
                "browser": browser,
            })));
        }
    }

    // Chromium 系浏览器会留后台常驻进程继续占着数据库，只能强制结束
    taskkill_image(image, true);
    for _ in 0..10 {
        tokio::time::sleep(Duration::from_millis(500)).await;
        if locked_cookie_db(&paths).is_none() {
            return Ok(HttpResponse::Ok().json(json!({
                "ok": true,
                "locked": false,
                "browser": browser,
            })));
        }
    }

    Ok(HttpResponse::Ok().json(json!({
        "ok": false,
        "locked": true,
        "browser": browser,
        "error": format!("{} 没有自动退出，请手动完全关闭后再重新下载", display),
    })))
}

async fn list_downloads(data: web::Data<Arc<AppState>>) -> Result<HttpResponse> {
    let mut files = Vec::new();

    if let Ok(entries) = fs::read_dir(&data.downloads_dir) {
        for entry in entries.filter_map(|e| e.ok()) {
            if let Ok(metadata) = entry.metadata() {
                if metadata.is_file() {
                    if let Ok(filename) = entry.file_name().into_string() {
                        let lower = filename.to_lowercase();
                        // 过滤掉真正的临时文件；分离流保留但标记为未合并
                        if lower.ends_with(".part")
                            || lower.ends_with(".aria2")
                            || lower.ends_with(".ytdl")
                            || lower.ends_with(".info.json")
                        {
                            continue;
                        }
                        if !is_media_file(&filename) {
                            continue;
                        }
                        let created = metadata
                            .created()
                            .or_else(|_| metadata.modified())
                            .unwrap_or(SystemTime::UNIX_EPOCH);
                        files.push(FileInfo {
                            incomplete: is_stream_file(&filename),
                            filename,
                            created_time: created
                                .duration_since(UNIX_EPOCH)
                                .unwrap_or_default()
                                .as_secs(),
                        });
                    }
                }
            }
        }
    }

    files.sort_by(|a, b| b.created_time.cmp(&a.created_time));
    Ok(HttpResponse::Ok().json(files))
}

// 重启锁：防止连点按钮导致同时拉起多个新进程（端口冲突，旧进程反复被杀）
static RESTARTING: AtomicBool = AtomicBool::new(false);

fn is_restarting() -> bool {
    RESTARTING.load(Ordering::SeqCst)
}

// 轻量健康检查：前端重启后轮询这个接口判断新进程是否已经能服务
async fn ping() -> HttpResponse {
    HttpResponse::Ok().json(json!({
        "ok": true,
        "restarting": is_restarting(),
        "pid": std::process::id(),
    }))
}

/// 重启整个后端服务：
/// 1. 停掉所有下载子进程（否则它们会变成界面看不到的孤儿进程）；
/// 2. 拉起新的 ydui.exe；
/// 3. 旧进程延迟退出，把 2333 端口让给新进程。
async fn restart_server() -> Result<HttpResponse> {
    // 连点保护：已经在重启流程中就不要再拉起第二个新进程
    if RESTARTING.swap(true, Ordering::SeqCst) {
        return Ok(HttpResponse::Accepted().json(json!({
            "ok": true,
            "already": true,
            "message": "服务器正在重启...",
        })));
    }

    // 先让下载循环停止续传，再把正在跑的 yt-dlp/aria2c 结束掉
    SHUTTING_DOWN.store(true, Ordering::SeqCst);
    let mut stopped = kill_children();
    // 稍等再扫一遍：重启瞬间可能正好有任务在续传拉起新的 yt-dlp
    tokio::time::sleep(Duration::from_millis(250)).await;
    stopped += kill_children();

    let current_exe = match std::env::current_exe() {
        Ok(path) => path,
        Err(error) => {
            RESTARTING.store(false, Ordering::SeqCst);
            SHUTTING_DOWN.store(false, Ordering::SeqCst);
            return Ok(HttpResponse::InternalServerError().json(json!({
                "ok": false,
                "error": format!("无法获取当前程序路径：{}", error),
            })));
        }
    };
    let base = resolve_base_dir();

    // 用 cmd 的 start 拉起新进程，而不是直接 CreateProcess：
    //  - start 会给新的 ydui.exe 开一个**可见的终端窗口**，
    //    重启后用户还能看到服务器输出（之前用 DETACHED_PROCESS 会让窗口彻底消失）；
    //  - 新进程有自己的控制台，旧进程退出、旧窗口关闭都不会把它带走。
    // 这里必须用 raw_arg 原样拼接命令行：Rust 默认会把引号转义成 \"，
    // cmd.exe 不认这种转义，start 会解析失败、新进程根本不启动。
    #[cfg(windows)]
    let mut launcher = {
        let mut cmd = std::process::Command::new("cmd");
        // CREATE_NO_WINDOW：cmd 自己不出黑框，窗口交给 start 创建的 ydui.exe
        cmd.creation_flags(0x08000000);
        cmd.raw_arg(format!(
            "/C start \"\" /D \"{}\" \"{}\"",
            base.display(),
            current_exe.display()
        ));
        cmd
    };

    #[cfg(not(windows))]
    let mut launcher = std::process::Command::new(&current_exe);

    launcher
        .current_dir(&base)
        // cmd 自身不需要输出，接空设备避免继承旧控制台的句柄
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    if let Err(error) = launcher.spawn() {
        RESTARTING.store(false, Ordering::SeqCst);
        SHUTTING_DOWN.store(false, Ordering::SeqCst);
        return Ok(HttpResponse::InternalServerError().json(json!({
            "ok": false,
            "error": format!("无法启动新进程：{}", error),
        })));
    }

    // 给响应留出时间发完再退出
    std::thread::spawn(|| {
        std::thread::sleep(Duration::from_millis(1200));
        std::process::exit(0);
    });

    Ok(HttpResponse::Ok().json(json!({
        "ok": true,
        "message": "服务器正在重启...",
        "stopped_downloads": stopped,
    })))
}

// ---------------------------------------------------------------------------
// yt-dlp 版本查询与自更新
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
struct YtdlpVersionQuery {
    proxy: Option<String>,
    #[serde(default)]
    force: bool,
}

#[derive(Deserialize)]
struct YtdlpUpdateRequest {
    proxy: Option<String>,
}

/// 最近一次查到的最新版本（版本号, 查询时间），避免频繁请求 GitHub 触发限流
static LATEST_CACHE: Mutex<Option<(String, u64)>> = Mutex::new(None);
const LATEST_CACHE_TTL_SECS: u64 = 600;

async fn ytdlp_current_version(base: &Path) -> std::result::Result<String, String> {
    let mut cmd = Command::new(tool_path(base, "yt-dlp"));
    cmd.arg("--version");

    #[cfg(windows)]
    {
        cmd.creation_flags(0x08000000);
    }

    let output = cmd
        .output()
        .await
        .map_err(|e| format!("无法运行 yt-dlp：{}", e))?;

    if !output.status.success() {
        return Err(format!(
            "yt-dlp --version 退出码 {}",
            output.status.code().unwrap_or(-1)
        ));
    }

    let version = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if version.is_empty() {
        Err("yt-dlp 没有返回版本号".to_string())
    } else {
        Ok(version)
    }
}

/// 用系统自带的 curl 发一次请求。
/// 不引入额外依赖：Windows 10+ 自带 curl.exe，Linux/Docker 镜像里装 curl 即可。
async fn run_curl(
    args: &[&str],
    proxy: Option<&str>,
) -> std::result::Result<std::process::Output, String> {
    let curl = if cfg!(windows) { "curl.exe" } else { "curl" };
    let mut cmd = Command::new(curl);
    cmd.args(["-sS", "-L", "-H", "User-Agent: ydui"]);
    cmd.args(args);

    if let Some(proxy) = proxy {
        cmd.args(["--proxy", proxy]);
    }

    #[cfg(windows)]
    {
        cmd.creation_flags(0x08000000);
    }

    cmd.output()
        .await
        .map_err(|e| format!("无法调用 curl（请确认系统里有 curl）：{}", e))
}

/// 把 GitHub 返回的 tag（可能带 v 前缀）统一成纯版本号。
fn normalize_version(tag: &str) -> String {
    tag.trim().trim_start_matches('v').trim().to_string()
}

/// 走 GitHub API 查最新 release。
/// 注意：未登录调用有频率限制（每小时 60 次），被限流时 GitHub 返回的 JSON
/// 里只有 message 字段、没有 tag_name，这里要把原文带出去方便排查。
async fn fetch_latest_via_api(proxy: Option<&str>) -> std::result::Result<String, String> {
    let output = run_curl(
        &[
            "--max-time",
            "20",
            "-H",
            "Accept: application/vnd.github+json",
            "https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest",
        ],
        proxy,
    )
    .await?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            format!("请求 GitHub 失败（curl 退出码 {}）", output.status.code().unwrap_or(-1))
        } else {
            format!("请求 GitHub 失败：{}", stderr)
        });
    }

    let json: serde_json::Value = serde_json::from_slice(&output.stdout)
        .map_err(|e| format!("解析 GitHub 响应失败：{}", e))?;

    if let Some(tag) = json.get("tag_name").and_then(|value| value.as_str()) {
        return Ok(normalize_version(tag));
    }

    // 被限流 / 被代理拦截时，GitHub 会返回 {"message": "..."}。
    let message = json
        .get("message")
        .and_then(|value| value.as_str())
        .unwrap_or("响应里没有 tag_name");
    Err(format!("GitHub API：{}", message))
}

/// 退路：请求 release 页面，让它自己跳转到 /releases/tag/<版本>。
/// 这条路不经过 API，不会被“每小时 60 次”的限流挡住。
async fn fetch_latest_via_redirect(proxy: Option<&str>) -> std::result::Result<String, String> {
    // curl 需要一个输出文件；Windows 用 NUL，类 Unix 用 /dev/null
    let sink = if cfg!(windows) { "NUL" } else { "/dev/null" };
    let output = run_curl(
        &[
            "--max-time",
            "20",
            "-o",
            sink,
            "-w",
            "%{url_effective}",
            "https://github.com/yt-dlp/yt-dlp/releases/latest",
        ],
        proxy,
    )
    .await?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            format!("打开 release 页面失败（curl 退出码 {}）", output.status.code().unwrap_or(-1))
        } else {
            format!("打开 release 页面失败：{}", stderr)
        });
    }

    let url = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let tag = url.rsplit("/tag/").next().unwrap_or_default().trim();
    let looks_like_version = !tag.is_empty()
        && tag.chars().next().map(|c| c.is_ascii_digit()).unwrap_or(false)
        && tag.chars().all(|c| c.is_ascii_digit() || c == '.' || c == '-');
    if !looks_like_version {
        return Err(format!("release 页面没有跳到版本标签：{}", url));
    }

    Ok(normalize_version(tag))
}

/// 查 yt-dlp 最新版本：先走 API，失败再走 release 页面重定向。
async fn fetch_latest_ytdlp_version(proxy: Option<&str>) -> std::result::Result<String, String> {
    match fetch_latest_via_api(proxy).await {
        Ok(version) => Ok(version),
        Err(api_error) => match fetch_latest_via_redirect(proxy).await {
            Ok(version) => Ok(version),
            Err(redirect_error) => Err(format!("{}；{}", api_error, redirect_error)),
        },
    }
}

async fn latest_ytdlp_version(
    proxy: Option<&str>,
    force: bool,
) -> std::result::Result<String, String> {
    if !force {
        if let Ok(cache) = LATEST_CACHE.lock() {
            if let Some((version, at)) = cache.as_ref() {
                if now_secs().saturating_sub(*at) < LATEST_CACHE_TTL_SECS {
                    return Ok(version.clone());
                }
            }
        }
    }

    let version = fetch_latest_ytdlp_version(proxy).await?;
    if let Ok(mut cache) = LATEST_CACHE.lock() {
        *cache = Some((version.clone(), now_secs()));
    }
    Ok(version)
}

/// 把 "2026.12.06" / "2026.12.06.123456" 解析成 (年, 月, 日)，解析不了返回 None。
fn parse_version(version: &str) -> Option<(u64, u64, u64)> {
    let core = version
        .trim()
        .split(|c| c == '-' || c == '+')
        .next()
        .unwrap_or_default();
    let mut parts = core.split('.');
    let major = parts.next()?.trim().parse::<u64>().ok()?;
    let minor = parts.next().unwrap_or("0").trim().parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").trim().parse::<u64>().ok()?;
    Some((major, minor, patch))
}

/// 当前版本是否已经是最新的；版本号解析不了时返回 None（前端显示"未知"）。
fn is_latest_version(current: &str, latest: &str) -> Option<bool> {
    let current = parse_version(current)?;
    let latest = parse_version(latest)?;
    Some(current >= latest)
}

async fn ytdlp_version(
    query: web::Query<YtdlpVersionQuery>,
    data: web::Data<Arc<AppState>>,
) -> Result<HttpResponse> {
    let base = data.base_dir.clone();
    let proxy = query
        .proxy
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());

    let (current, current_error) = match ytdlp_current_version(&base).await {
        Ok(version) => (Some(version), None),
        Err(error) => (None, Some(error)),
    };
    let (latest, latest_error) = match latest_ytdlp_version(proxy, query.force).await {
        Ok(version) => (Some(version), None),
        Err(error) => (None, Some(error)),
    };

    let is_latest = match (&current, &latest) {
        (Some(current), Some(latest)) => is_latest_version(current, latest),
        _ => None,
    };

    Ok(HttpResponse::Ok().json(json!({
        "ok": current.is_some(),
        "path": existing_tool(&base, "yt-dlp")
            .map(|path| path.to_string_lossy().into_owned())
            .unwrap_or_else(|| "yt-dlp".to_string()),
        "current": current,
        "current_error": current_error,
        "latest": latest,
        "latest_error": latest_error,
        "is_latest": is_latest,
    })))
}

/// 调用 yt-dlp 官方自更新（`yt-dlp -U`），它会校验并原地替换 yt-dlp.exe。
async fn ytdlp_update(
    body: Option<web::Json<YtdlpUpdateRequest>>,
    data: web::Data<Arc<AppState>>,
) -> Result<HttpResponse> {
    let base = data.base_dir.clone();
    let proxy = body
        .and_then(|body| body.into_inner().proxy)
        .map(|proxy| proxy.trim().to_string())
        .filter(|proxy| !proxy.is_empty());

    // 正在下载时替换 yt-dlp.exe 容易出问题，先拒绝
    {
        let downloads = data.downloads.read().await;
        let active = downloads
            .values()
            .filter(|status| {
                matches!(status.state.as_str(), "queued" | "downloading" | "merging")
            })
            .count();
        if active > 0 {
            return Ok(HttpResponse::Conflict().json(json!({
                "ok": false,
                "error": format!(
                    "还有 {} 个下载任务正在进行，请等任务结束后再更新 yt-dlp。",
                    active
                ),
            })));
        }
    }

    let mut cmd = Command::new(tool_path(&base, "yt-dlp"));
    cmd.arg("-U");
    if let Some(proxy) = &proxy {
        // yt-dlp 的更新走 urllib，认环境变量里的代理
        cmd.env("HTTP_PROXY", proxy).env("HTTPS_PROXY", proxy);
    }

    #[cfg(windows)]
    {
        cmd.creation_flags(0x08000000);
    }

    let output = match cmd.output().await {
        Ok(output) => output,
        Err(error) => {
            return Ok(HttpResponse::Ok().json(json!({
                "ok": false,
                "output": "",
                "error": format!("无法运行 yt-dlp：{}", error),
                "current": null,
                "latest": null,
                "is_latest": null,
            })));
        }
    };

    let mut stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let mut success = output.status.success();
    let mut error = if success {
        None
    } else if stderr.is_empty() {
        Some(format!("yt-dlp -U 退出码 {}", output.status.code().unwrap_or(-1)))
    } else {
        Some(stderr)
    };

    // 更新后缓存作废，版本号重新读一遍
    if let Ok(mut cache) = LATEST_CACHE.lock() {
        *cache = None;
    }
    let mut current = ytdlp_current_version(&base).await.ok();
    let mut latest = latest_ytdlp_version(proxy.as_deref(), true).await.ok();

    // yt-dlp 自己的更新器有时会“说更新成功，但文件没换成”，
    // 典型原因：更新请求被代理/权限挡掉，或者 -U 只更新了别的副本。
    // 这里以“磁盘上的版本号是否真的变了”为准，没变就改用 curl 直接下载官方最新版覆盖。
    let outdated_now = match (&current, &latest) {
        (Some(current), Some(latest)) => is_latest_version(current, latest),
        _ => None,
    };

    if outdated_now == Some(true) {
        // 本来就已经是最新版：-U 报错（常见是连不上 GitHub）也不该显示成“更新失败”
        success = true;
        if error.is_some() {
            stdout.push_str(
                "\n[系统] 当前已经是最新版本（yt-dlp -U 没连上 GitHub，不影响使用）。",
            );
            error = None;
        }
    } else if outdated_now == Some(false) || !success {
        match download_latest_ytdlp(&base, proxy.as_deref()).await {
            Ok(size) => {
                stdout.push_str(&format!(
                    "\n[系统] yt-dlp 自身的更新器没有生效，已改为直接下载官方最新版覆盖（{} 字节）。",
                    size
                ));
                if let Ok(mut cache) = LATEST_CACHE.lock() {
                    *cache = None;
                }
                current = ytdlp_current_version(&base).await.ok();
                latest = latest_ytdlp_version(proxy.as_deref(), true).await.ok();
                success = true;
                error = None;
            }
            Err(fallback_error) => {
                if success {
                    stdout.push_str(&format!(
                        "\n[系统] yt-dlp 报告的版本没有更新，直接下载也没成功：{}",
                        fallback_error
                    ));
                } else {
                    error = Some(match error {
                        Some(first) => format!("{}；直接下载也没成功：{}", first, fallback_error),
                        None => format!("直接下载最新版失败：{}", fallback_error),
                    });
                }
            }
        }
    }

    let is_latest = match (&current, &latest) {
        (Some(current), Some(latest)) => is_latest_version(current, latest),
        _ => None,
    };

    Ok(HttpResponse::Ok().json(json!({
        "ok": success,
        "output": stdout,
        "error": error,
        "current": current,
        "latest": latest,
        "is_latest": is_latest,
    })))
}

/// 直接用 curl 下载官方 release 里的 yt-dlp 可执行文件，替换本地版本。
/// 只在 `yt-dlp -U` 没能真正把文件换掉时兜底，保证“点了更新就真的升级”。
async fn download_latest_ytdlp(
    base: &Path,
    proxy: Option<&str>,
) -> std::result::Result<u64, String> {
    let asset = if cfg!(windows) { "yt-dlp.exe" } else { "yt-dlp" };
    let target = base.join(exe_name("yt-dlp"));
    let temp = base.join(format!("{}.download", exe_name("yt-dlp")));
    let backup = base.join(format!("{}.bak", exe_name("yt-dlp")));

    let url = format!(
        "https://github.com/yt-dlp/yt-dlp/releases/latest/download/{}",
        asset
    );
    let temp_text = temp.to_string_lossy().into_owned();
    // 这个网络环境下直连 GitHub 很慢（20 MB 可能要十来分钟），所以：
    //  - 超时给到 30 分钟；
    //  - 断线用 --retry 重试；
    //  - -C - 断点续传，上次下到一半的文件这次接着下。
    let output = run_curl(
        &[
            "--max-time",
            "1800",
            "--retry",
            "3",
            "--retry-delay",
            "2",
            "-C",
            "-",
            "-o",
            &temp_text,
            &url,
        ],
        proxy,
    )
    .await?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            format!("下载最新版失败（curl 退出码 {}）", output.status.code().unwrap_or(-1))
        } else {
            format!("下载最新版失败：{}", stderr)
        });
    }

    // 校验：可执行文件必须以 "MZ" 开头，且体积合理，避免把错误页面当成程序替换进去
    let size = fs::metadata(&temp).map(|meta| meta.len()).unwrap_or(0);
    let mut magic = [0u8; 2];
    let head_ok = fs::File::open(&temp)
        .and_then(|mut file| std::io::Read::read_exact(&mut file, &mut magic))
        .is_ok();
    if size < 5 * 1024 * 1024 || !head_ok || &magic != b"MZ" {
        let _ = fs::remove_file(&temp);
        return Err(format!("下载到的文件不是有效的程序（{} 字节），已放弃替换", size));
    }

    // 先把旧文件挪走（Windows 下不能直接覆盖正在被映射的 exe），再放新文件
    if target.is_file() {
        let _ = fs::remove_file(&backup);
        fs::rename(&target, &backup)
            .map_err(|e| format!("无法备份旧的 yt-dlp（可能还在运行）：{}", e))?;
    }

    if let Err(error) = fs::rename(&temp, &target) {
        let _ = fs::rename(&backup, &target);
        let _ = fs::remove_file(&temp);
        return Err(format!("替换 yt-dlp 失败：{}", error));
    }

    Ok(size)
}

/// 重启时新进程由 `start` 拉起，控制台窗口是新的；
/// 但标准句柄有可能还指着旧进程的控制台（旧窗口一关就变成无效句柄，
/// 之后的 println! 会直接 panic）。这里在启动最早期把 std 句柄
/// 重新指向本进程自己的 CONOUT$/CONIN$，保证日志一定写进自己的窗口。
#[cfg(windows)]
fn ensure_console_handles() {
    use std::os::windows::io::AsRawHandle;

    #[link(name = "kernel32")]
    extern "system" {
        fn SetStdHandle(which: u32, handle: *mut std::ffi::c_void) -> i32;
    }

    const STD_INPUT_HANDLE: u32 = -10i32 as u32;
    const STD_OUTPUT_HANDLE: u32 = -11i32 as u32;
    const STD_ERROR_HANDLE: u32 = -12i32 as u32;

    if let Ok(conout) = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open("CONOUT$")
    {
        let handle = conout.as_raw_handle() as *mut std::ffi::c_void;
        unsafe {
            SetStdHandle(STD_OUTPUT_HANDLE, handle);
            SetStdHandle(STD_ERROR_HANDLE, handle);
        }
        // 句柄要跟着进程活到最后，故意不关闭
        std::mem::forget(conout);
    }

    if let Ok(conin) = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open("CONIN$")
    {
        let handle = conin.as_raw_handle() as *mut std::ffi::c_void;
        unsafe {
            SetStdHandle(STD_INPUT_HANDLE, handle);
        }
        std::mem::forget(conin);
    }
}

#[cfg(not(windows))]
fn ensure_console_handles() {}

#[actix_web::main]
async fn main() -> std::io::Result<()> {
    ensure_console_handles();
    env_logger::init_from_env(env_logger::Env::new().default_filter_or("info"));

    let base = resolve_base_dir();
    let downloads_dir = base.join(DOWNLOADS_DIR);
    tokio::fs::create_dir_all(&downloads_dir).await?;
    tokio::fs::create_dir_all(base.join(STATE_DIR)).await?;
    cleanup_task_logs(&base);

    println!("服务器启动在:");

    let app_state = Arc::new(AppState {
        downloads: RwLock::new(HashMap::new()),
        semaphore: tokio::sync::Semaphore::new(1),
        base_dir: base.clone(),
        downloads_dir: downloads_dir.clone(),
    });

    let files_dir = downloads_dir.clone();
    let make_server = move || {
        let files_dir = files_dir.clone();
        let app_state = app_state.clone();
        HttpServer::new(move || {
            App::new()
                .app_data(web::Data::new(app_state.clone()))
                .wrap(Logger::default())
                .wrap(
                    Cors::default()
                        .allow_any_origin()
                        .allow_any_method()
                        .allow_any_header()
                        .max_age(3600),
                )
                .service(
                    web::scope("/api")
                        .route("/download", web::post().to(start_download))
                        .route("/status/{id}", web::get().to(get_status))
                        .route("/list", web::get().to(list_downloads))
                        .route("/restart", web::post().to(restart_server))
                        .route("/ping", web::get().to(ping))
                        .route("/tasks", web::get().to(get_tasks))
                        .route("/browser-cookies", web::get().to(browser_cookies))
                        .route("/browser-cookies/close", web::post().to(close_browser))
                        .route("/ytdlp/version", web::get().to(ytdlp_version))
                        .route("/ytdlp/update", web::post().to(ytdlp_update)),
                )
                .service(
                    actix_files::Files::new("/downloads", files_dir.clone())
                        .show_files_listing()
                        .use_last_modified(true),
                )
                .route("/{filename:.*}", web::get().to(handle_static_files))
        })
    };

    let addr = if cfg!(windows) {
        println!("  IPv4: http://127.0.0.1:{}", PORT);
        format!("127.0.0.1:{}", PORT)
    } else {
        println!("  IPv4/IPv6: http://[::]:{}", PORT);
        format!("[::]:{}", PORT)
    };

    // 重启时新进程会比旧进程早一点抢端口，直接 bind 会因为端口被占用而立刻退出，
    // 所以这里带退避地重试绑定，等旧进程真正释放 2333。
    let mut attempt = 0u32;
    let server = loop {
        match make_server().bind(&addr) {
            Ok(bound) => break bound,
            Err(error) => {
                attempt += 1;
                if attempt >= 30 {
                    eprintln!("无法绑定端口 {}（已重试 {} 次）：{}", PORT, attempt, error);
                    return Err(error);
                }
                if attempt == 1 {
                    eprintln!("端口 {} 仍被占用（旧进程可能还没退出），等待释放...", PORT);
                }
                std::thread::sleep(Duration::from_millis(500));
            }
        }
    };
    if attempt > 0 {
        println!("端口 {} 已在第 {} 次尝试后成功绑定", PORT, attempt + 1);
    }

    println!("下载目录: {}", downloads_dir.display());
    println!("工具目录: {}", base.display());

    server.run().await
}
