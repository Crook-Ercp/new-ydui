# YDUI

一个本地的视频/音频下载小工具：双击 `launch.bat` 启动后，浏览器自动打开 `http://127.0.0.1:2333`，在网页上粘贴链接即可下载（支持 B 站、YouTube 等 yt-dlp 能解析的站点），下载文件保存在程序目录的 `downloads` 文件夹。

## 直接下载（推荐，免编译 / 免 Git）

[**ydui-win64-portable-v1.1.1.zip (约 103 MB)**](https://github.com/Crook-Ercp/new-ydui/releases/download/v1.1.1/ydui-win64-portable-v1.1.1.zip)

下载后解压，进入 `ydui` 文件夹，双击 `launch.bat` 即可。压缩包里已经带了全部依赖：

| 组件 | 版本 | 用途 |
|---|---|---|
| `ydui.exe` | 自编译版 v1.1.1 | 主程序（Rust + Actix Web 网页界面） |
| `yt-dlp.exe` | 2026.12.12 | 解析与下载引擎 |
| `ffmpeg.exe` | 7.1 (gyan essentials) | 音视频合并（DASH 分离流必需） |
| `aria2c.exe` | aria2-next 3.1.3 | 可选的多线程下载模式 |
| `node.exe` | v24.21.0 | 供 yt-dlp 计算 YouTube n-challenge 签名 |

压缩包的 SHA256 写在 [Release 说明](https://github.com/Crook-Ercp/new-ydui/releases/tag/v1.1.1) 里（本文件也在包内，所以在包内写自身哈希会自相矛盾）。

> 压缩包里**没有** `cookies.txt`（含登录凭据，不能公开）。仓库里 `src/` 与 `static/` 是完整可编译源码（`cargo build --release`），二进制通过 [Releases](../../releases) 分发。

## 文件说明

| 文件 | 作用 |
|---|---|
| `launch.bat` | 启动脚本。切到 exe 所在目录、把当前目录加入 `PATH`、创建 `downloads`、后台运行日志收集、打开网页、启动 `ydui.exe` |
| `yt-dlp.conf` | yt-dlp 的默认参数。强制 MP4（H.264 + AAC）、开启 50 次重试与断点续传、`--js-runtimes node`、可用时走本地代理 `127.0.0.1:7897` |
| `repair-download.ps1` | 单链接修复/续传脚本。当某个视频只剩 `.part` 或没有音轨时，用它重新下载并合并 |
| `log-collector.ps1` | 后台日志收集，只保留最近 3 份日志 |
| `修复说明.md` | 一次「下载完成但没有声音」问题的完整排查记录与根因分析 |

## 使用方法

1. 打开 [Releases](../../releases)，下载最新的 `ydui-win64-portable-vX.Y.Z.zip`，解压到任意目录（路径不要含中文或特殊字符更稳）。
2. 进入解压出来的 `ydui` 文件夹，确认里面有：`ydui.exe`、`yt-dlp.exe`、`ffmpeg.exe`、`aria2c.exe`、`node.exe`、`launch.bat`、`yt-dlp.conf`。
3. 需要下载登录后才能看的站点时，自己放一份 `cookies.txt` 到同一目录（压缩包不含它）。
   > 界面上的「从浏览器读取 Cookie」**目前只有 Firefox 可用**：新版 Chrome / Edge / Brave 的 Cookie 使用 App-Bound 加密，yt-dlp 无法解密（上游限制 [yt-dlp#10927](https://github.com/yt-dlp/yt-dlp/issues/10927)）。选这几个浏览器时界面会直接说明，并提示改用 Firefox 或导出 `cookies.txt`。
4. 双击 `launch.bat`。首次运行会弹出防火墙提示，允许即可。
5. 浏览器自动打开 `http://127.0.0.1:2333`，粘贴链接开始下载，文件落在 `downloads` 文件夹。

> 不要直接双击 `ydui.exe`，请用 `launch.bat` 启动——它负责设置好工具查找路径。

## 下载失败 / 没有声音怎么办

先用 `repair-download.ps1` 对这个链接做一次续传修复：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\repair-download.ps1 -Url "视频链接"
```

如果仍然失败，看 [修复说明.md](修复说明.md) 里的排查过程：绝大多数情况是音频流中途断流，`yt-dlp.conf` 里的 `--retries 50` 与 `--continue` 就是为此准备的。

`yt-dlp.conf` 中默认写了 `--proxy http://127.0.0.1:7897`（对应 Clash/Mihomo 默认端口）。如果你本地没有这个代理，**删掉这一行**，否则所有请求都会失败。

## 上游依赖

| 组件 | 用途 |
|---|---|
| [yt-dlp](https://github.com/yt-dlp/yt-dlp) | 实际的解析与下载引擎 |
| [FFmpeg](https://ffmpeg.org/) | 音视频合并（DASH 分离流必须） |
| [aria2](https://aria2.github.io/) | 可选的 Aria2 多线程下载模式 |
| [Node.js](https://nodejs.org/) | 供 yt-dlp 执行 YouTube 的 n-challenge 签名计算 |

这些组件各自遵循其原始许可证，本仓库只做分发不做修改。

## 免责声明

本工具仅用于个人学习与备份已获授权的内容。请遵守目标站点的服务条款与当地法律，不要用于下载或传播侵权内容。
