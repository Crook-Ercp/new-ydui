/**
 * Copyright (c) 2025 cap153 <cap15369@gmail.com>
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

const translations = {
    en: {
        'app-subtitle': 'Video Downloader',
        'theme-toggle': 'Switch dark / light theme',
        'close': 'Close',
        'section-basic': 'Basic settings',
        'section-basic-hint': 'Paste a video link, pick a quality, then start',
        'section-advanced': 'Advanced options',
        'section-advanced-hint': 'Proxy · Cookies · Downloader · Custom args',
        'browse-files': 'Browse all files',
        'video-url': 'Video URL:',
        'video-url-placeholder': 'Enter YouTube video URL',
        'video-quality': 'Video Quality:',
        'quality-best': 'Best Quality',
        'proxy': 'Proxy Settings:',
        'proxy-placeholder': 'e.g., socks5://127.0.0.1:1080',
        'cookie-text': 'Cookie Content:',
        'cookie-text-placeholder': 'Paste cookie content',
        'cookie-file': 'Or Upload Cookie File:',
        'use-aria2': 'Enable Aria2 Downloader (Multi-threaded)',
        'use-aria2-hint': 'If downloads fail, untick this to use the built-in yt-dlp downloader instead.',
        'download-btn': 'Start Download',
        'downloads-title': 'Downloads',
        'downloads-empty': 'No downloads yet',
        'downloads-empty-hint': 'Paste a video link to start downloading',
        'preparing': 'Preparing...',
        'download-failed': 'Download Failed:',
        'status-update-failed': 'Status Update Failed',
        'retry': 'Retry',
        'incomplete': 'Unmerged temporary stream (audio may be missing)',
        'download-completed': 'Download completed',
        'command-preview': 'Command Preview:',
        'quality-none': 'None',
        'custom-args': 'Custom Arguments:',
        'custom-args-placeholder': 'e.g., --extract-audio --audio-format mp3',
        'presets-title': 'Common options',
        'presets-hint': 'Ticked options are appended to the command; an option you type yourself with the same name overrides the preset.',
        'preset-audio-title': 'Audio only (MP3)',
        'preset-audio-desc': 'Keep the sound only; it is converted to MP3 after the download.',
        'preset-subs-title': 'Download subtitle files',
        'preset-subs-desc': 'Save provided and auto-generated subtitles (Simplified Chinese + English) as separate .srt/.vtt files.',
        'preset-embedSubs-title': 'Embed subtitles',
        'preset-embedSubs-desc': 'Write the subtitles into the video file so players can switch them.',
        'preset-thumbnail-title': 'Save thumbnail',
        'preset-thumbnail-desc': 'Also save the video thumbnail as a separate image.',
        'preset-metadata-title': 'Embed metadata & cover',
        'preset-metadata-desc': 'Write title, artist, upload date and the cover into the video file.',
        'preset-sponsorblock-title': 'Skip sponsors & promos',
        'preset-sponsorblock-desc': 'Automatically cut out SponsorBlock-marked ads, sponsorships and "subscribe" reminders.',
        'preset-noPlaylist-title': 'Single video only',
        'preset-noPlaylist-desc': 'When the link points to a playlist, download only this one video instead of the whole list.',
        'preset-rateLimit-title': 'Limit to 5 MB/s',
        'preset-rateLimit-desc': 'Cap the download speed so it does not eat all bandwidth. Type --limit-rate 2M above to override it.',
        'preset-browser-title': 'Cookies from browser',
        'preset-browser-desc': 'Use the account already signed in to your browser instead of cookies.txt. Handy when a site asks you to sign in. The browser must be closed first: while it runs, it locks the cookie database.',
        'logs-title': 'Download Logs',
        'logs-empty': 'Live yt-dlp progress and plain-language notes will show up here',
        'clear-logs': 'Clear Logs',
        'copy-logs': 'Copy Logs',
        'logs-copied': 'Logs copied to clipboard',
        'copy-failed': 'Copy failed: ',
        'logs-friendly': 'Plain-language notes',
        'logs-show-raw': 'Show raw output',
        'logs-hint': 'Tick "Show raw output" to see the original yt-dlp lines.',
        'loading-files': 'Loading downloaded files...',
        'no-files': 'No downloaded files',
        'load-failed': 'Failed to load files:',
        'badge-queued': 'Queued',
        'badge-downloading': 'Downloading',
        'badge-merging': 'Merging',
        'badge-completed': 'Completed',
        'badge-failed': 'Failed',
        'badge-incomplete': 'Unmerged',
        'cancel': 'Cancel',
        'confirm': 'OK',

        // ---- yt-dlp 版本 ----
        'ytdlp-checking': 'Checking…',
        'ytdlp-panel-title': 'yt-dlp engine',
        'ytdlp-current': 'Current version',
        'ytdlp-latest': 'Latest version',
        'ytdlp-status': 'Status',
        'ytdlp-check': 'Check for updates',
        'ytdlp-update': 'Update to latest',
        'ytdlp-updating': 'Updating…',
        'ytdlp-state-checking': 'Checking…',
        'ytdlp-state-latest': 'Up to date',
        'ytdlp-state-outdated': 'Update available',
        'ytdlp-state-unknown': 'Unknown',
        'ytdlp-unavailable': 'Unavailable',
        'ytdlp-update-confirm': 'yt-dlp will be updated to the latest version. Downloads are paused while it runs. Continue?',
        'ytdlp-update-success': 'yt-dlp updated to {version}',
        'ytdlp-update-failed': 'Update failed: ',
        'ytdlp-check-failed': 'Check failed: ',
        'ytdlp-output-title': 'Update output',

        // ---- 界面切换坞 ----
        'dock-pages': 'Interface',
        'dock-classic': 'Classic',
        'dock-classic-desc': 'Warm stone',
        'dock-focus': 'Focus',
        'dock-focus-desc': 'Ink green',
        'dock-console': 'Console',
        'dock-console-desc': 'Terminal',
        'dock-aurora': 'Aurora',
        'dock-aurora-desc': 'Glass',

        // ---- 重启服务 ----
        'restart-server': 'Restart Server',
        'restart-title': 'Restart server',
        'restart-confirm': 'This restarts the whole backend service: the web UI and every running download worker.',
        'restart-active-warning': '{n} download(s) are running and will be interrupted. Downloaded fragments are kept, so resubmitting the same link resumes them.',
        'restart-now': 'Restart now',
        'restart-failed': 'Failed to restart server:',
        'restart-overlay-title': 'Restarting the server…',
        'restart-overlay-sub': 'The page reloads automatically once the new server is ready. Keep this tab open.',
        'restart-overlay-done': 'Server is back. Reloading…',
        'restart-timeout': 'The server did not come back up within 30 seconds. Please start ydui.exe manually and refresh the page.',

        // ---- Cookies from browser ----
        'browser-cookie-locked-title': '{browser} is locking the cookie database',
        'browser-cookie-locked-message': '{browser} is running, so it holds the cookie database open exclusively. yt-dlp cannot read your sign-in state while it does, and the download would fail immediately.',
        'browser-cookie-locked-warning': 'Saving the download will close every {browser} window first (background processes included, forcibly ended if needed) so the cookies can be read. {browser} reopens with your tabs restored.',
        'browser-cookie-close-confirm': 'Close {browser} and download',
        'browser-cookie-closing': 'Closing {browser}…',
        'browser-cookie-close-failed': 'Could not close {browser}: ',
        'browser-cookie-appbound-title': '{browser} cookies are App-Bound encrypted',
        'browser-cookie-appbound-message': 'Newer Chromium browsers encrypt their cookies so that only the browser itself can read them; yt-dlp gets the ciphertext but cannot decrypt it (upstream limit, yt-dlp#10927). Closing {browser} does not help.',
        'browser-cookie-appbound-warning': 'Workarounds: install an export extension such as "Get cookies.txt LOCALLY", export the site and paste the content into "Cookie Content" (simplest), or install Firefox, sign in there and pick Firefox above (its cookies stay readable).'
    },
    zh: {
        'app-subtitle': '视频下载器',
        'theme-toggle': '切换深色 / 浅色主题',
        'close': '关闭',
        'section-basic': '基本设置',
        'section-basic-hint': '粘贴视频链接，选择画质后开始下载',
        'section-advanced': '高级选项',
        'section-advanced-hint': '代理 · Cookie · 下载器 · 自定义参数',
        'browse-files': '浏览全部文件',
        'video-url': '视频链接：',
        'video-url-placeholder': '请输入YouTube视频链接',
        'video-quality': '视频画质：',
        'quality-best': '最佳画质',
        'proxy': '代理设置：',
        'proxy-placeholder': '例如: socks5://127.0.0.1:1080',
        'cookie-text': 'Cookie 内容：',
        'cookie-text-placeholder': '粘贴 cookie 内容',
        'cookie-file': '或上传 Cookie 文件：',
        'use-aria2': '启用 Aria2 下载器（多线程下载）',
        'use-aria2-hint': '如果下载失败，可以取消勾选，改用 yt-dlp 内置下载器。',
        'download-btn': '开始下载',
        'downloads-title': '下载列表',
        'downloads-empty': '还没有下载任务',
        'downloads-empty-hint': '粘贴视频链接即可开始下载',
        'preparing': '准备下载...',
        'download-failed': '下载失败：',
        'status-update-failed': '更新状态失败',
        'retry': '重试',
        'incomplete': '未合并的临时流（可能缺少音频）',
        'download-completed': '下载完成',
        'command-preview': '命令预览：',
        'quality-none': '无',
        'custom-args': '自定义参数：',
        'custom-args-placeholder': '例如: --extract-audio --audio-format mp3',
        'presets-title': '常用参数',
        'presets-hint': '勾选后会自动追加到命令里；手动输入的同名参数会覆盖预设值。',
        'preset-audio-title': '只下音频（MP3）',
        'preset-audio-desc': '只要声音，下载后自动转成 MP3。',
        'preset-subs-title': '下载字幕文件',
        'preset-subs-desc': '保存视频自带字幕和自动生成的字幕（简体中文 + 英文），字幕是单独的 .srt/.vtt 文件。',
        'preset-embedSubs-title': '字幕内嵌进视频',
        'preset-embedSubs-desc': '把字幕直接写进视频文件，播放器里可以切换字幕。',
        'preset-thumbnail-title': '保存封面图',
        'preset-thumbnail-desc': '同时把视频封面保存成一张单独的图片。',
        'preset-metadata-title': '写入元数据与封面',
        'preset-metadata-desc': '把标题、作者、上传时间等信息和封面一起写进视频文件。',
        'preset-sponsorblock-title': '跳过赞助与推广',
        'preset-sponsorblock-desc': '自动剪掉 SponsorBlock 标记的广告、赞助、"关注"提示等片段。',
        'preset-noPlaylist-title': '只下单个视频',
        'preset-noPlaylist-desc': '链接是播放列表时，只下载当前这一个视频，不把整个列表拉下来。',
        'preset-rateLimit-title': '限速 5 MB/s',
        'preset-rateLimit-desc': '限制下载速度，避免占满带宽；想换数值直接在上面的输入框里写 --limit-rate 2M 即可覆盖。',
        'preset-browser-title': '从浏览器读取 Cookie',
        'preset-browser-desc': '不依赖 cookies.txt，直接用浏览器里已登录的账号；YouTube 提示要登录时很有用。浏览器需先关闭，否则会锁住 Cookie 数据库导致读取失败。',
        'logs-title': '下载日志',
        'logs-empty': '开始下载后，这里会显示 yt-dlp 的实时进度与中文说明',
        'clear-logs': '清除日志',
        'copy-logs': '复制日志',
        'logs-copied': '日志已复制到剪贴板',
        'copy-failed': '复制失败：',
        'logs-friendly': '中文解释',
        'logs-show-raw': '显示原始输出',
        'logs-hint': '勾选"显示原始输出"可看到 yt-dlp 原文，便于排查',
        'loading-files': '加载已下载文件列表...',
        'no-files': '暂无已下载文件',
        'load-failed': '加载失败:',
        'badge-queued': '排队中',
        'badge-downloading': '下载中',
        'badge-merging': '合并中',
        'badge-completed': '已完成',
        'badge-failed': '失败',
        'badge-incomplete': '未合并',
        'cancel': '取消',
        'confirm': '确定',

        // ---- yt-dlp 版本 ----
        'ytdlp-checking': '检查中…',
        'ytdlp-panel-title': 'yt-dlp 下载引擎',
        'ytdlp-current': '当前版本',
        'ytdlp-latest': '最新版本',
        'ytdlp-status': '状态',
        'ytdlp-check': '检查更新',
        'ytdlp-update': '更新到最新版本',
        'ytdlp-updating': '正在更新…',
        'ytdlp-state-checking': '检查中…',
        'ytdlp-state-latest': '已是最新',
        'ytdlp-state-outdated': '有新版本',
        'ytdlp-state-unknown': '未知',
        'ytdlp-unavailable': '无法获取',
        'ytdlp-update-confirm': '将把 yt-dlp 更新到最新版本，更新期间不能下载。确定继续吗？',
        'ytdlp-update-success': 'yt-dlp 已更新到 {version}',
        'ytdlp-update-failed': '更新失败：',
        'ytdlp-check-failed': '检查失败：',
        'ytdlp-output-title': '更新输出',

        // ---- 界面切换坞 ----
        'dock-pages': '界面',
        'dock-classic': '经典版',
        'dock-classic-desc': '暖石',
        'dock-focus': '专注版',
        'dock-focus-desc': '墨绿',
        'dock-console': '控制台版',
        'dock-console-desc': '终端',
        'dock-aurora': '极光版',
        'dock-aurora-desc': '玻璃',

        // ---- 重启服务 ----
        'restart-server': '重启服务',
        'restart-title': '重启服务',
        'restart-confirm': '将重启整个后端服务：网页界面和所有正在运行的下载进程都会重新启动。',
        'restart-active-warning': '当前有 {n} 个下载任务正在进行，重启会中断它们。已下载的分片会保留，重新提交同一链接即可续传。',
        'restart-now': '立即重启',
        'restart-failed': '重启服务器失败：',
        'restart-overlay-title': '正在重启服务…',
        'restart-overlay-sub': '新服务就绪后页面会自动刷新，请不要关闭此页面',
        'restart-overlay-done': '服务已恢复，正在刷新页面…',
        'restart-timeout': '服务器 30 秒内没有恢复，请手动启动 ydui.exe 后刷新页面。',

        // ---- 从浏览器读取 Cookie ----
        'browser-cookie-locked-title': '{browser} 正在锁定 Cookie 数据库',
        'browser-cookie-locked-message': '{browser} 运行时会把 Cookie 数据库独占打开，yt-dlp 读不到你的登录状态，下载会立刻失败。',
        'browser-cookie-locked-warning': '继续下载会先关闭所有 {browser} 窗口（含后台进程，必要时强制结束），让 yt-dlp 能读到 Cookie；下次打开 {browser} 时标签页会自动恢复。',
        'browser-cookie-close-confirm': '关闭 {browser} 并下载',
        'browser-cookie-closing': '正在关闭 {browser}…',
        'browser-cookie-close-failed': '关闭 {browser} 失败：',
        'browser-cookie-appbound-title': '{browser} 的 Cookie 是 App-Bound 加密',
        'browser-cookie-appbound-message': '新版 Chromium 浏览器把 Cookie 加密成只有浏览器自己能解开的形式，yt-dlp 拿到密文也解不了（上游限制 yt-dlp#10927）。关掉 {browser} 也没用。',
        'browser-cookie-appbound-warning': '可行做法：① 在 {browser} 里装「Get cookies.txt LOCALLY」这类导出扩展，导出该站点的 cookies.txt，把内容粘贴到「Cookie 内容」框（最省事）；② 或安装 Firefox 并登录同一站点，在上面改选 Firefox（Firefox 的 Cookie 始终可读）。'
    }
};

class I18n {
    constructor() {
        this.currentLang = localStorage.getItem('ydui-language') || 'zh';
        this.langBtn = document.getElementById('lang-switch');
        this.initEventListeners();
        this.updateLanguage();
    }

    initEventListeners() {
        this.langBtn.addEventListener('click', () => {
            this.currentLang = this.currentLang === 'zh' ? 'en' : 'zh';
            localStorage.setItem('ydui-language', this.currentLang);
            this.updateLanguage();
            window.downloadManager?.onLanguageChanged();
        });
    }

    updateLanguage() {
        this.langBtn.textContent = this.currentLang === 'zh' ? 'EN' : '中文';

        document.querySelectorAll('[data-i18n]').forEach(element => {
            const key = element.getAttribute('data-i18n');
            element.textContent = translations[this.currentLang][key];
        });

        document.querySelectorAll('[data-i18n-placeholder]').forEach(element => {
            const key = element.getAttribute('data-i18n-placeholder');
            element.placeholder = translations[this.currentLang][key];
        });

        // 纯图标按钮没有可见文字，用 title 提供可访问的名称
        document.querySelectorAll('[data-i18n-title]').forEach(element => {
            const key = element.getAttribute('data-i18n-title');
            element.title = translations[this.currentLang][key];
            element.setAttribute('aria-label', translations[this.currentLang][key]);
        });
    }

    /** 取文案；vars 用来替换文案里的 {name} 占位符 */
    getText(key, vars) {
        let text = translations[this.currentLang][key] ?? key;
        if (vars) {
            Object.entries(vars).forEach(([name, value]) => {
                text = text.split('{' + name + '}').join(String(value));
            });
        }
        return text;
    }
}

window.I18n = I18n;
