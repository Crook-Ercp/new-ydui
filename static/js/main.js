/**
 * Copyright (c) 2025 cap153 <cap15369@gmail.com>
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

const BADGE_STATES = ['queued', 'downloading', 'merging', 'completed', 'failed', 'incomplete'];

// 常用参数预设：勾选后追加到 yt-dlp 命令里
const PRESET_ARGS = {
    audio: '--extract-audio --audio-format mp3',
    subs: '--write-subs --write-auto-subs --sub-langs zh-Hans,en',
    embedSubs: '--write-subs --write-auto-subs --embed-subs',
    thumbnail: '--write-thumbnail',
    metadata: '--embed-metadata --embed-thumbnail',
    sponsorblock: '--sponsorblock-remove all',
    noPlaylist: '--no-playlist',
    rateLimit: '--limit-rate 5M'
};

const EMPTY_ICON = `
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor"
         stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M12 4v11"/>
        <path d="M7.5 10.5L12 15l4.5-4.5"/>
        <path d="M5 19h14"/>
    </svg>`;

class DownloadManager {
    constructor() {
        // 获取所有需要的 DOM 元素
        const elements = {
            downloadBtn: document.getElementById('download-btn'),
            downloadBtnLabel: document.getElementById('download-btn-label'),
            videoUrl: document.getElementById('video-url'),
            proxy: document.getElementById('proxy'),
            useAria2: document.getElementById('use-aria2'),
            videoQuality: document.getElementById('video-quality'),
            downloadsContainer: document.getElementById('downloads-container'),
            customArgs: document.getElementById('custom-args'),
            logsContainer: document.getElementById('logs-container'),
            logsRawToggle: document.getElementById('logs-raw'),
            logsFriendlyToggle: document.getElementById('logs-friendly'),
            clearLogsBtn: document.getElementById('clear-logs'),
            copyLogsBtn: document.getElementById('copy-logs'),
            logsPanel: document.querySelector('.logs-panel'),
            logsToggle: document.getElementById('logs-toggle'),
            cookieText: document.getElementById('cookie-text'),
            cookieFile: document.getElementById('cookie-file'),
            sidebar: document.querySelector('.sidebar'),
            restartBtn: document.getElementById('restart-server'),
            themeToggle: document.getElementById('theme-toggle'),
            downloadsCount: document.getElementById('downloads-count'),
            advancedCard: document.getElementById('advanced-card'),

            // 常用参数预设
            presetBrowserSelect: document.getElementById('preset-browser-select'),
            presetBrowserCode: document.getElementById('preset-browser-code'),

            // yt-dlp 版本按钮与面板
            ytdlpAnchor: document.getElementById('ytdlp-anchor'),
            ytdlpBtn: document.getElementById('ytdlp-btn'),
            ytdlpPanel: document.getElementById('ytdlp-panel'),
            ytdlpClose: document.getElementById('ytdlp-close'),
            ytdlpCheck: document.getElementById('ytdlp-check'),
            ytdlpUpdate: document.getElementById('ytdlp-update'),
            ytdlpChipVersion: document.getElementById('ytdlp-chip-version'),
            ytdlpChipState: document.getElementById('ytdlp-chip-state'),
            ytdlpCurrent: document.getElementById('ytdlp-current'),
            ytdlpLatest: document.getElementById('ytdlp-latest'),
            ytdlpStatus: document.getElementById('ytdlp-status'),
            ytdlpNote: document.getElementById('ytdlp-note'),
            ytdlpOutput: document.getElementById('ytdlp-output'),

            // 全局提示 / 确认对话框 / 重启遮罩
            toastContainer: document.getElementById('toast-container'),
            confirmModal: document.getElementById('confirm-modal'),
            confirmBackdrop: document.getElementById('confirm-backdrop'),
            confirmTitle: document.getElementById('confirm-title'),
            confirmMessage: document.getElementById('confirm-message'),
            confirmWarning: document.getElementById('confirm-warning'),
            confirmOk: document.getElementById('confirm-ok'),
            confirmCancel: document.getElementById('confirm-cancel'),
            restartOverlay: document.getElementById('restart-overlay'),
            restartSpinner: document.getElementById('restart-spinner'),
            restartOverlayTitle: document.getElementById('restart-overlay-title'),
            restartOverlaySub: document.getElementById('restart-overlay-sub')
        };

        // 检查必需元素
        const missingElements = Object.entries(elements)
            .filter(([, element]) => !element)
            .map(([key]) => key);

        if (missingElements.length > 0) {
            throw new Error(`Missing required DOM elements: ${missingElements.join(', ')}`);
        }

        Object.assign(this, elements);

        // 常用参数预设的勾选框
        this.presetChecks = Array.from(document.querySelectorAll('.preset-check'));

        // 保存每个任务提交时的参数，失败后可以一键重试
        this.requests = {};

        // 日志面板：中文解释 / 原始输出
        this.showRaw = localStorage.getItem('ydui-logs-raw') === 'true';
        this.friendly = localStorage.getItem('ydui-logs-friendly') !== 'false';
        this.logEntries = [];
        this.logSeen = new Set();
        this.logProgressEntry = null;
        this.activeLogTask = null;
        if (this.logsRawToggle) this.logsRawToggle.checked = this.showRaw;
        if (this.logsFriendlyToggle) this.logsFriendlyToggle.checked = this.friendly;
        this.logsContainer.dataset.empty = window.i18n.getText('logs-empty');

        // yt-dlp 版本信息（来自 /api/ytdlp/version）
        this.ytdlpInfo = null;
        this.ytdlpBusy = false;

        // 初始化日志面板状态
        const logsPanelCollapsed = localStorage.getItem('ydui-logs-collapsed') === 'true';
        if (logsPanelCollapsed || window.matchMedia("(orientation: portrait)").matches) {
            this.logsPanel.classList.add('collapsed');
        }

        // 添加屏幕方向变化监听
        window.matchMedia("(orientation: portrait)").addEventListener("change", (e) => {
            if (e.matches) {  // 切换到竖屏
                this.logsPanel.classList.add('collapsed');
            }
        });

        this.initEventListeners();
        this.initTheme();
        this.loadSettings();
        this.updateButtonText();
        this.checkYtdlpVersion();
    }

    // --------------------------------------------------------------
    // 主题：跟随系统，或使用手动选择（保存在 localStorage）
    // --------------------------------------------------------------
    initTheme() {
        const root = document.documentElement;
        const media = window.matchMedia('(prefers-color-scheme: dark)');

        const current = () => {
            const explicit = root.getAttribute('data-theme');
            if (explicit === 'light' || explicit === 'dark') return explicit;
            return media.matches ? 'dark' : 'light';
        };

        const sync = () => {
            if (!this.themeToggle) return;
            const isDark = current() === 'dark';
            this.themeToggle.setAttribute('aria-pressed', isDark ? 'true' : 'false');
        };

        if (this.themeToggle) {
            this.themeToggle.addEventListener('click', () => {
                const next = current() === 'dark' ? 'light' : 'dark';
                root.setAttribute('data-theme', next);
                try {
                    localStorage.setItem('ydui-theme', next);
                } catch (error) {
                    console.warn('无法保存主题设置：', error);
                }
                sync();
            });
        }

        // 用户没有手动选择时，跟随系统主题变化
        const onSystemChange = () => {
            if (!root.hasAttribute('data-theme')) sync();
        };
        if (typeof media.addEventListener === 'function') {
            media.addEventListener('change', onSystemChange);
        } else if (typeof media.addListener === 'function') {
            media.addListener(onSystemChange);
        }

        sync();
    }

    // 侧边栏计数：只统计真实的下载条目
    updateDownloadsCount() {
        if (!this.downloadsCount || !this.downloadsContainer) return;
        const items = this.downloadsContainer.querySelectorAll('.download-item');
        this.downloadsCount.textContent = String(items.length);
        this.downloadsCount.hidden = items.length === 0;
    }

    initEventListeners() {
        const handlers = {
            downloadBtn: () => this.startDownload(),
            useAria2: () => { this.saveSettings(); this.updateButtonText(); },
            videoQuality: () => { this.saveSettings(); this.updateButtonText(); },
            videoUrl: () => this.updateButtonText(),
            proxy: () => { this.saveSettings(); this.updateButtonText(); },
            cookieText: () => { this.saveSettings(); this.updateButtonText(); },
            cookieFile: () => {
                const file = this.cookieFile.files[0];
                if (file) {
                    const reader = new FileReader();
                    reader.onload = (e) => {
                        this.cookieText.value = e.target.result;
                        this.saveSettings();
                        this.updateButtonText();
                    };
                    reader.readAsText(file);
                }
            },
            customArgs: () => { this.saveSettings(); this.updateButtonText(); },
            clearLogsBtn: () => this.clearLogs(),
            copyLogsBtn: () => this.copyLogs(),
            logsRawToggle: () => {
                this.showRaw = this.logsRawToggle.checked;
                localStorage.setItem('ydui-logs-raw', this.showRaw ? 'true' : 'false');
                this.renderAllLogs();
            },
            logsFriendlyToggle: () => {
                this.friendly = this.logsFriendlyToggle.checked;
                localStorage.setItem('ydui-logs-friendly', this.friendly ? 'true' : 'false');
                this.renderAllLogs();
            },
            logsToggle: () => {
                this.logsPanel.classList.toggle('collapsed');
                localStorage.setItem('ydui-logs-collapsed', this.logsPanel.classList.contains('collapsed'));
            },
            restartBtn: () => this.restartServer()
        };

        // 修改事件监听的方式
        Object.entries(handlers).forEach(([key, handler]) => {
            const element = this[key];
            if (element) {
                if (element.tagName === 'INPUT' && element.type === 'text') {
                    // 对文本输入框同时监听 input 和 change 事件
                    element.addEventListener('input', handler);
                    element.addEventListener('change', handler);
                } else if (element.tagName === 'TEXTAREA') {
                    // 对文本区域同时监听 input 和 change 事件
                    element.addEventListener('input', handler);
                    element.addEventListener('change', handler);
                    element.addEventListener('blur', handler);  // 添加失去焦点事件
                } else {
                    // 其他元素使用原来的逻辑
                    element.addEventListener('click' in element ? 'click' : 'input', handler);
                }
            }
        });

        // 复选框用 change 更可靠（click 在部分浏览器里会晚于 checked 更新）
        if (this.logsRawToggle) this.logsRawToggle.addEventListener('change', handlers.logsRawToggle);
        if (this.logsFriendlyToggle) this.logsFriendlyToggle.addEventListener('change', handlers.logsFriendlyToggle);

        // ---- 常用参数预设 ----
        this.presetChecks.forEach(check => {
            check.addEventListener('change', () => {
                this.syncPresetCard(check);
                this.saveSettings();
                this.updateButtonText();
            });
        });
        this.presetBrowserSelect.addEventListener('change', () => {
            this.syncBrowserCookiePreset();
            this.saveSettings();
            this.updateButtonText();
        });

        // 回车直接开始下载
        this.videoUrl.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
                event.preventDefault();
                this.startDownload();
            }
        });

        // ---- yt-dlp 版本面板 ----
        this.ytdlpBtn.addEventListener('click', () => {
            if (this.ytdlpPanel.hidden) this.openYtdlpPanel();
            else this.closeYtdlpPanel();
        });
        this.ytdlpClose.addEventListener('click', () => this.closeYtdlpPanel());
        this.ytdlpCheck.addEventListener('click', () => this.checkYtdlpVersion(true));
        this.ytdlpUpdate.addEventListener('click', () => this.updateYtdlp());

        // 点面板外面 / 按 Esc 关闭
        document.addEventListener('mousedown', (event) => {
            if (this.ytdlpPanel.hidden) return;
            if (this.ytdlpAnchor.contains(event.target)) return;
            this.closeYtdlpPanel();
        });
        document.addEventListener('keydown', (event) => {
            if (event.key === 'Escape' && !this.ytdlpPanel.hidden) {
                this.closeYtdlpPanel();
                this.ytdlpBtn.focus();
            }
        });

        // 高级选项的展开状态记忆
        if (this.advancedCard) {
            const saved = localStorage.getItem('ydui-advanced-open');
            if (saved === 'false') this.advancedCard.open = false;

            this.advancedCard.addEventListener('toggle', () => {
                try {
                    localStorage.setItem('ydui-advanced-open', this.advancedCard.open ? 'true' : 'false');
                } catch (error) {
                    console.warn('无法保存高级选项状态：', error);
                }
            });
        }
    }

    /** 语言切换后，JS 动态生成的文案要跟着重画 */
    onLanguageChanged() {
        this.loadExistingDownloads();
        this.updateButtonText();
        this.renderYtdlp();
        this.logsContainer.dataset.empty = window.i18n.getText('logs-empty');
        if (this.overlayState) this.showRestartOverlay(this.overlayState);
        window.renderPageDock?.();
    }

    loadSettings() {
        const settings = JSON.parse(localStorage.getItem('ydui-settings') || '{}');
        this.useAria2.checked = settings.useAria2 || false;
        this.videoQuality.value = settings.videoQuality || 'best';
        this.customArgs.value = settings.customArgs || '';
        this.proxy.value = settings.proxy || '';
        this.cookieText.value = settings.cookieText || '';

        const presets = settings.presets || {};
        this.presetChecks.forEach(check => {
            check.checked = !!presets[check.dataset.preset];
            this.syncPresetCard(check);
        });
        if (settings.browserCookies) this.presetBrowserSelect.value = settings.browserCookies;
        this.syncBrowserCookiePreset();
    }

    saveSettings() {
        const presets = {};
        this.presetChecks.forEach(check => {
            presets[check.dataset.preset] = check.checked;
        });

        localStorage.setItem('ydui-settings', JSON.stringify({
            useAria2: this.useAria2.checked,
            videoQuality: this.videoQuality.value,
            customArgs: this.customArgs.value,
            proxy: this.proxy.value,
            cookieText: this.cookieText.value,
            presets,
            browserCookies: this.presetBrowserSelect.value
        }));
    }

    /** 勾选框变化时同步卡片高亮 */
    syncPresetCard(check) {
        const card = check.closest('.preset-card');
        if (card) card.classList.toggle('is-on', check.checked);
        if (check.dataset.preset === 'browserCookies') this.syncBrowserCookiePreset();
    }

    /** 「从浏览器读取 Cookie」预设：选择框可用状态 + 参数展示 */
    syncBrowserCookiePreset() {
        const check = document.querySelector('.preset-check[data-preset="browserCookies"]');
        const enabled = check ? check.checked : false;
        this.presetBrowserSelect.disabled = !enabled;
        this.presetBrowserCode.textContent = `--cookies-from-browser ${this.presetBrowserSelect.value}`;
    }

    /** 当前勾选的预设对应的 yt-dlp 参数 */
    getPresetArgs() {
        const args = [];
        this.presetChecks.forEach(check => {
            if (!check.checked) return;
            const id = check.dataset.preset;
            if (id === 'browserCookies') {
                args.push(`--cookies-from-browser ${this.presetBrowserSelect.value}`);
            } else if (PRESET_ARGS[id]) {
                args.push(PRESET_ARGS[id]);
            }
        });
        return args;
    }

    /** 是否选了「从浏览器读取 Cookie」：此时不能再带 --cookies，yt-dlp 会报错 */
    usesBrowserCookies() {
        return this.getPresetArgs().some(arg => arg.startsWith('--cookies-from-browser'));
    }

    /**
     * 浏览器运行时会把 Cookie 数据库独占锁住，yt-dlp 读不到 Cookie 必然失败。
     * 提交下载前先预检，被锁时引导用户关闭浏览器再继续。
     */
    async ensureBrowserCookiesReady() {
        const i18n = window.i18n;
        const browser = this.presetBrowserSelect.value;

        let state = null;
        try {
            const response = await fetch(`/api/browser-cookies?browser=${encodeURIComponent(browser)}`, { cache: 'no-store' });
            if (response.ok) state = await response.json();
        } catch (error) {
            // 预检本身出错就别拦着下载，交给 yt-dlp 自己报错
            return true;
        }
        if (!state || !state.supported || (!state.locked && !state.app_bound)) return true;

        const display = state.display || browser;

        // App-Bound 加密：Cookie 只有浏览器自己能解密，关浏览器也没用，只能换 Firefox 或导出 cookies.txt
        if (state.app_bound) {
            await this.confirmDialog({
                title: i18n.getText('browser-cookie-appbound-title', { browser: display }),
                message: i18n.getText('browser-cookie-appbound-message', { browser: display }),
                warning: i18n.getText('browser-cookie-appbound-warning', { browser: display }),
                confirmText: i18n.getText('confirm'),
                cancelText: i18n.getText('cancel')
            });
            return false;
        }
        const confirmed = await this.confirmDialog({
            title: i18n.getText('browser-cookie-locked-title', { browser: display }),
            message: i18n.getText('browser-cookie-locked-message', { browser: display }),
            warning: i18n.getText('browser-cookie-locked-warning', { browser: display }),
            confirmText: i18n.getText('browser-cookie-close-confirm', { browser: display }),
            cancelText: i18n.getText('cancel'),
            danger: true
        });
        if (!confirmed) return false;

        this.toast(i18n.getText('browser-cookie-closing', { browser: display }), 'info', 8000);
        try {
            const response = await fetch('/api/browser-cookies/close', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ browser })
            });
            const result = await response.json();
            if (result.ok && !result.locked) return true;
            const message = i18n.getText('browser-cookie-close-failed', { browser: display });
            this.toast(message + (result.error || ''), 'error', 8000);
            return false;
        } catch (error) {
            const message = i18n.getText('browser-cookie-close-failed', { browser: display });
            this.toast(message + error.message, 'error', 8000);
            return false;
        }
    }

    async startDownload() {
        if (!this.videoUrl.value.trim()) {
            this.toast(window.i18n.getText('video-url-placeholder'), 'warning');
            this.videoUrl.focus();
            return;
        }

        // 选了「从浏览器读取 Cookie」就先确认浏览器没锁着 Cookie 数据库
        if (this.usesBrowserCookies() && !(await this.ensureBrowserCookiesReady())) {
            return;
        }

        const customArgs = [...this.getPresetArgs(), this.customArgs.value.trim()]
            .filter(Boolean)
            .join(' ');

        const data = {
            url: this.videoUrl.value.trim(),
            proxy: this.proxy.value || null,
            cookie_text: this.cookieText.value || null,
            use_aria2: this.useAria2.checked,
            quality: this.videoQuality.value,
            custom_args: customArgs || null
        };

        const submitted = await this.submitDownload(data, data.url);
        if (submitted) {
            this.videoUrl.value = '';
            this.updateButtonText();
        }
    }

    async submitDownload(data, label) {
        try {
            const response = await fetch('/api/download', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data)
            });

            if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
            const responseData = await response.json();
            this.requests[responseData.id] = data;
            this.addDownloadItem(responseData.id, label || data.url);
            return true;
        } catch (error) {
            this.toast(window.i18n.getText('download-failed') + error.message, 'error');
            return false;
        }
    }

    addDownloadItem(id, url) {
        const downloadItem = document.createElement('div');
        downloadItem.className = 'download-item';
        downloadItem.dataset.id = id;
        downloadItem.dataset.state = 'queued';

        const head = document.createElement('div');
        head.className = 'item-head';
        const badge = document.createElement('span');
        badge.className = 'item-badge';
        badge.dataset.state = 'queued';
        badge.textContent = window.i18n.getText('badge-queued');
        const percent = document.createElement('span');
        percent.className = 'item-percent';
        head.append(badge, percent);

        const title = document.createElement('div');
        title.className = 'title';
        title.textContent = url;

        const progress = document.createElement('div');
        progress.className = 'progress';
        const progressBar = document.createElement('div');
        progressBar.className = 'progress-bar loading';
        progressBar.style.width = '100%';
        progress.appendChild(progressBar);

        const status = document.createElement('div');
        status.className = 'status';
        status.textContent = window.i18n.getText('preparing');

        downloadItem.append(head, title, progress, status);

        this.downloadsContainer.prepend(downloadItem);
        this.updateDownloadsCount();
        this.startProgressUpdates(id, downloadItem);
    }

    /** 刷新条目上的状态徽章与百分比 */
    updateItemBadge(element, state, progress) {
        const badge = element.querySelector('.item-badge');
        if (badge && BADGE_STATES.includes(state)) {
            badge.dataset.state = state;
            badge.textContent = window.i18n.getText('badge-' + state);
        }

        const percent = element.querySelector('.item-percent');
        if (percent) {
            const show = (state === 'downloading' || state === 'merging')
                && typeof progress === 'number' && progress > 0;
            percent.textContent = show ? `${Math.min(100, progress).toFixed(1)}%` : '';
        }
    }

    async startProgressUpdates(id, element) {
        const progressBar = element.querySelector('.progress-bar');
        const statusText = element.querySelector('.status');
        const titleDiv = element.querySelector('.title');

        let lastLog = '';
        while (true) {
            try {
                const response = await fetch(`/api/status/${encodeURIComponent(id)}`);
                if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
                const data = await response.json();

                element.dataset.state = data.state || '';
                this.updateItemBadge(element, data.state || '', data.progress);

                if (typeof data.progress === 'number' && data.progress > 0) {
                    progressBar.classList.remove('loading');
                    progressBar.style.width = `${Math.min(100, Math.max(0, data.progress))}%`;
                }

                if (data.state === 'completed') {
                    statusText.textContent = window.i18n.getText('download-completed');
                    statusText.classList.remove('error', 'warning');
                } else if (data.state === 'failed') {
                    statusText.textContent = data.error
                        ? `${data.status}：${data.error}`
                        : (data.status || window.i18n.getText('download-failed'));
                    statusText.classList.add('error');
                    progressBar.classList.remove('loading');
                    progressBar.classList.add('failed');
                } else {
                    statusText.textContent = data.status || window.i18n.getText('preparing');
                }

                if (data.filename && data.state === 'completed') {
                    this.updateDownloadTitle(titleDiv, data.filename);
                }

                // 后端每次返回完整日志，这里只处理新增部分
                if (data.log && data.log !== lastLog) {
                    const delta = data.log.startsWith(lastLog)
                        ? data.log.slice(lastLog.length)
                        : data.log;
                    if (delta) this.appendLog(delta, id);
                    lastLog = data.log;
                }

                if (['completed', 'failed', 'cancelled'].includes(data.state)) {
                    progressBar.classList.remove('loading');
                    if (data.state === 'failed') {
                        this.addRetryButton(id, element, data.url);
                    }
                    break;
                }

                await new Promise(resolve => setTimeout(resolve, 1000));
            } catch (error) {
                progressBar.classList.remove('loading');
                statusText.textContent = window.i18n.getText('status-update-failed');
                statusText.classList.add('error');
                break;
            }
        }
    }

    addRetryButton(id, element, url) {
        if (element.querySelector('.retry-btn')) return;
        if (!this.requests[id]) return;

        const button = document.createElement('button');
        button.className = 'retry-btn';
        button.textContent = window.i18n.getText('retry');
        button.addEventListener('click', () => {
            const request = this.requests[id];
            button.disabled = true;
            this.submitDownload(request, url).then((submitted) => {
                if (submitted) {
                    element.remove();
                    this.updateDownloadsCount();
                } else {
                    button.disabled = false;
                }
            });
        });
        element.appendChild(button);
    }

    updateDownloadTitle(titleDiv, filename) {
        titleDiv.textContent = filename;
        titleDiv.setAttribute('role', 'button');
        titleDiv.setAttribute('data-filename', filename);

        const newTitle = titleDiv.cloneNode(true);
        newTitle.addEventListener('click', () => {
            window.open(`/downloads/${encodeURIComponent(filename)}`, '_blank');
        });
        titleDiv.parentNode.replaceChild(newTitle, titleDiv);
    }

    renderEmptyState() {
        const i18n = window.i18n;
        this.downloadsContainer.innerHTML = `
            <div class="empty-state">
                <span class="empty-icon">${EMPTY_ICON}</span>
                <div class="empty-title">${i18n.getText('downloads-empty')}</div>
                <p class="empty-hint">${i18n.getText('downloads-empty-hint')}</p>
            </div>
        `;
    }

    async loadExistingDownloads() {
        if (!this.downloadsContainer) return;

        try {
            const [filesResponse, tasksResponse] = await Promise.all([
                fetch('/api/list'),
                fetch('/api/tasks')
            ]);

            if (!filesResponse.ok) throw new Error(`HTTP error! status: ${filesResponse.status}`);
            if (!tasksResponse.ok) throw new Error(`HTTP error! status: ${tasksResponse.status}`);

            const [files, tasks] = await Promise.all([
                filesResponse.json(),
                tasksResponse.json()
            ]);

            this.downloadsContainer.innerHTML = '';

            // 显示正在进行/失败的任务（完成的由文件列表展示，避免重复）
            let shown = 0;
            Object.entries(tasks).forEach(([id, task]) => {
                const state = task.state || 'downloading';
                if (['queued', 'downloading', 'merging', 'failed'].includes(state)) {
                    const label = task.url || `任务 ${id.slice(0, 8)}`;
                    this.addDownloadItem(id, label);
                    shown += 1;
                }
            });

            // 显示已下载文件；未合并的 .fxxxxx 分离流会标记为“未完成”
            if (files.length > 0) {
                files.sort((a, b) => b.created_time - a.created_time)
                    .forEach(file => this.createDownloadItem(file));
            } else if (shown === 0) {
                this.renderEmptyState();
            }
        } catch (error) {
            this.downloadsContainer.innerHTML = `
                <div class="empty-state empty-error">
                    <div class="empty-title">${window.i18n.getText('load-failed')}</div>
                    <p class="empty-hint">${error.message}</p>
                </div>
            `;
        }
        this.updateDownloadsCount();
    }

    createDownloadItem(file) {
        const downloadItem = document.createElement('div');
        downloadItem.className = 'download-item';
        downloadItem.dataset.state = file.incomplete ? 'incomplete' : 'completed';

        const head = document.createElement('div');
        head.className = 'item-head';
        const badge = document.createElement('span');
        badge.className = 'item-badge';
        badge.dataset.state = file.incomplete ? 'incomplete' : 'completed';
        badge.textContent = window.i18n.getText(file.incomplete ? 'badge-incomplete' : 'badge-completed');
        head.appendChild(badge);

        const date = new Date(file.created_time * 1000);
        const title = document.createElement('div');
        title.className = 'title';
        title.setAttribute('role', 'button');
        title.setAttribute('data-filename', file.filename);
        title.textContent = file.filename;

        const progress = document.createElement('div');
        progress.className = 'progress';
        const progressBar = document.createElement('div');
        progressBar.className = 'progress-bar';
        progressBar.style.width = '100%';
        progress.appendChild(progressBar);

        const status = document.createElement('div');
        status.className = 'status';
        if (file.incomplete) {
            progressBar.classList.add('warning');
            status.classList.add('warning');
            status.textContent = window.i18n.getText('incomplete');
        } else {
            status.textContent = `${window.i18n.getText('download-completed')} (${date.toLocaleString()})`;
        }

        downloadItem.append(head, title, progress, status);

        title.addEventListener('click', () => {
            window.open(`/downloads/${encodeURIComponent(file.filename)}`, '_blank');
        });

        this.downloadsContainer.appendChild(downloadItem);
    }

    updateButtonText() {
        let command = ['yt-dlp'];

        const quality = this.videoQuality.value;
        if (quality !== 'none') {
            const cap = quality === 'best' ? '' : `[height<=${quality}]`;
            const formatArg = `bv[vcodec^=avc1]${cap}+ba[ext=m4a]/bv${cap}+ba[ext=m4a]/bv${cap}+ba/b[ext=mp4]${cap}/b${cap}/b`;
            command.push(`-f "${formatArg}"`);
        }

        command.push('--merge-output-format mp4');
        command.push('--retries 50 --fragment-retries 50 --continue');

        if (this.proxy.value) command.push(`--proxy "${this.proxy.value}"`);
        if (this.useAria2.checked) {
            command.push('--external-downloader "aria2c"');
            command.push('--external-downloader-args "aria2c:-x 8 -k 1m"');
        }
        const presetArgs = this.getPresetArgs();
        if ((this.cookieText.value || this.cookieFile.files[0]) && !this.usesBrowserCookies()) {
            command.push('--cookies "cookies.txt"');
        }
        if (presetArgs.length) command.push(presetArgs.join(' '));
        if (this.customArgs.value.trim()) command.push(this.customArgs.value.trim());
        if (this.videoUrl.value) command.push(`"${this.videoUrl.value}"`);

        this.downloadBtn.title = command.join(' ');
        this.downloadBtnLabel.textContent = window.i18n.getText('download-btn');
    }

    // ------------------------------------------------------------------
    // 全局提示 / 确认对话框
    // ------------------------------------------------------------------

    /** 右下角弹出提示，替代 alert */
    toast(message, kind = 'info', timeout = 3600) {
        const toast = document.createElement('div');
        toast.className = `toast toast-${kind}`;
        toast.setAttribute('role', kind === 'error' ? 'alert' : 'status');

        const icon = document.createElement('span');
        icon.className = 'toast-icon';
        icon.textContent = kind === 'success' ? '✓' : kind === 'error' ? '!' : kind === 'warning' ? '!' : 'i';

        const text = document.createElement('span');
        text.className = 'toast-text';
        text.textContent = message;

        toast.append(icon, text);
        this.toastContainer.appendChild(toast);
        requestAnimationFrame(() => toast.classList.add('show'));

        setTimeout(() => {
            toast.classList.remove('show');
            setTimeout(() => toast.remove(), 260);
        }, timeout);
    }

    /** 确认对话框，替代 confirm；返回 Promise<boolean> */
    confirmDialog({ title, message, warning = '', confirmText = '', cancelText = '', danger = false }) {
        return new Promise((resolve) => {
            const i18n = window.i18n;
            this.confirmTitle.textContent = title || i18n.getText('confirm');
            this.confirmMessage.textContent = message || '';
            this.confirmWarning.textContent = warning;
            this.confirmWarning.hidden = !warning;
            this.confirmOk.textContent = confirmText || i18n.getText('confirm');
            this.confirmCancel.textContent = cancelText || i18n.getText('cancel');
            this.confirmOk.classList.toggle('danger', danger);

            const onKey = (event) => {
                if (event.key === 'Escape') {
                    event.preventDefault();
                    close(false);
                }
            };

            const close = (result) => {
                document.removeEventListener('keydown', onKey, true);
                this.confirmOk.onclick = null;
                this.confirmCancel.onclick = null;
                this.confirmBackdrop.onclick = null;
                this.confirmModal.hidden = true;
                resolve(result);
            };

            this.confirmOk.onclick = () => close(true);
            this.confirmCancel.onclick = () => close(false);
            this.confirmBackdrop.onclick = () => close(false);
            document.addEventListener('keydown', onKey, true);

            this.confirmModal.hidden = false;
            this.confirmOk.focus();
        });
    }

    // ------------------------------------------------------------------
    // yt-dlp 版本：显示当前版本 / 是否最新 / 一键更新
    // ------------------------------------------------------------------

    openYtdlpPanel() {
        this.ytdlpPanel.hidden = false;
        this.ytdlpBtn.setAttribute('aria-expanded', 'true');
    }

    closeYtdlpPanel() {
        this.ytdlpPanel.hidden = true;
        this.ytdlpBtn.setAttribute('aria-expanded', 'false');
    }

    /** 拉取当前版本与 GitHub 上的最新版本 */
    async checkYtdlpVersion(force = false) {
        if (this.ytdlpBusy) return;

        const params = new URLSearchParams();
        if (force) params.set('force', 'true');
        const proxy = (this.proxy.value || '').trim();
        if (proxy) params.set('proxy', proxy);
        const query = params.toString();

        this.ytdlpInfo = { checking: true };
        this.renderYtdlp();

        try {
            const response = await fetch('/api/ytdlp/version' + (query ? '?' + query : ''), { cache: 'no-store' });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            this.ytdlpInfo = await response.json();
        } catch (error) {
            this.ytdlpInfo = { ok: false, current_error: error.message };
        }
        this.renderYtdlp();
    }

    /** 按 this.ytdlpInfo 重画按钮与面板（语言切换、刷新后都会调用） */
    renderYtdlp() {
        const i18n = window.i18n;
        const info = this.ytdlpInfo || {};
        const current = info.current || '';
        const latest = info.latest || '';

        this.ytdlpChipVersion.textContent = current || '--';
        this.ytdlpCurrent.textContent = current || i18n.getText('ytdlp-unavailable');
        this.ytdlpLatest.textContent = latest || i18n.getText('ytdlp-unavailable');

        let state = 'unknown';
        if (info.checking) {
            state = 'checking';
        } else if (info.is_latest === true) {
            state = 'latest';
        } else if (info.is_latest === false) {
            state = 'outdated';
        } else if (!current || (!latest && info.latest_error)) {
            state = 'error';
        }

        const stateKey = {
            checking: 'ytdlp-state-checking',
            latest: 'ytdlp-state-latest',
            outdated: 'ytdlp-state-outdated',
            error: 'ytdlp-state-unknown',
            unknown: 'ytdlp-state-unknown'
        }[state];

        this.ytdlpBtn.dataset.state = state;
        this.ytdlpStatus.dataset.state = state;
        this.ytdlpChipState.textContent = i18n.getText(stateKey);
        this.ytdlpStatus.textContent = i18n.getText(stateKey);

        const note = info.current_error || info.latest_error || '';
        this.ytdlpNote.textContent = note;
        this.ytdlpNote.hidden = !note;

        // 只有确认“有新版本”时才允许点更新；检查中/更新中禁用按钮
        this.ytdlpCheck.disabled = this.ytdlpBusy || !!info.checking;
        this.ytdlpUpdate.disabled = this.ytdlpBusy || info.is_latest !== false;
    }

    /** 调用后端执行 yt-dlp 自更新 */
    async updateYtdlp() {
        if (this.ytdlpBusy) return;
        const i18n = window.i18n;

        const confirmed = await this.confirmDialog({
            title: i18n.getText('ytdlp-update'),
            message: i18n.getText('ytdlp-update-confirm'),
            confirmText: i18n.getText('ytdlp-update')
        });
        if (!confirmed) return;

        this.ytdlpBusy = true;
        this.ytdlpUpdate.textContent = i18n.getText('ytdlp-updating');
        this.ytdlpOutput.textContent = i18n.getText('ytdlp-updating');
        this.ytdlpOutput.hidden = false;
        this.renderYtdlp();

        try {
            const response = await fetch('/api/ytdlp/update', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ proxy: (this.proxy.value || '').trim() || null })
            });
            const data = await response.json().catch(() => null);

            if (!response.ok || !data || data.ok === false) {
                const message = (data && data.error) || `HTTP ${response.status}`;
                this.ytdlpOutput.textContent = (data && data.output) || message;
                this.toast(i18n.getText('ytdlp-update-failed') + message, 'error', 7000);
                if (data && data.current) this.ytdlpInfo = data;
                return;
            }

            this.ytdlpOutput.textContent = data.output || '';
            this.ytdlpInfo = data;
            this.toast(i18n.getText('ytdlp-update-success', { version: data.current || '' }), 'success');
        } catch (error) {
            this.ytdlpOutput.textContent = error.message;
            this.toast(i18n.getText('ytdlp-update-failed') + error.message, 'error', 7000);
        } finally {
            this.ytdlpBusy = false;
            this.ytdlpUpdate.textContent = i18n.getText('ytdlp-update');
            this.renderYtdlp();
        }
    }

    // ------------------------------------------------------------------
    // 重启服务
    // ------------------------------------------------------------------

    showRestartOverlay(state) {
        this.overlayState = state;
        const i18n = window.i18n;
        this.restartSpinner.classList.toggle('done', state === 'done');
        this.restartOverlayTitle.textContent = state === 'done'
            ? i18n.getText('restart-overlay-done')
            : i18n.getText('restart-overlay-title');
        this.restartOverlaySub.textContent = i18n.getText('restart-overlay-sub');
        this.restartOverlay.hidden = false;
    }

    hideRestartOverlay() {
        this.overlayState = null;
        this.restartOverlay.hidden = true;
    }

    async restartServer() {
        if (this._restarting) return;
        const i18n = window.i18n;

        // 先看看有没有任务在跑，弹窗里如实告诉用户
        let active = 0;
        try {
            const response = await fetch('/api/tasks', { cache: 'no-store' });
            if (response.ok) {
                const tasks = await response.json();
                active = Object.values(tasks)
                    .filter(task => ['queued', 'downloading', 'merging'].includes(task.state))
                    .length;
            }
        } catch (error) {
            // 拿不到任务列表不影响重启
        }

        const confirmed = await this.confirmDialog({
            title: i18n.getText('restart-title'),
            message: i18n.getText('restart-confirm'),
            warning: active > 0 ? i18n.getText('restart-active-warning', { n: active }) : '',
            confirmText: i18n.getText('restart-now'),
            danger: true
        });
        if (!confirmed) return;

        this._restarting = true;
        this.restartBtn.disabled = true;
        this.showRestartOverlay('progress');

        // 服务器可能在回包之前就已经退出，这种网络错误不算失败，
        // 所以这里不直接报错，而是统一走下面的“等新进程起来”轮询。
        let response = null;
        try {
            response = await fetch('/api/restart', { method: 'POST' });
        } catch (error) {
            console.warn('restart request connection dropped (expected while the server exits):', error);
        }

        if (response) {
            let payload = null;
            try {
                payload = await response.json();
            } catch (error) {
                payload = null;
            }

            if (!response.ok || (payload && payload.ok === false)) {
                this.hideRestartOverlay();
                this._restarting = false;
                this.restartBtn.disabled = false;
                const message = (payload && payload.error) || `HTTP ${response.status}`;
                this.toast(i18n.getText('restart-failed') + message, 'error', 7000);
                return;
            }
        }

        // 旧进程在退出前会一直报 restarting=true，新进程起来后是 false，
        // 所以只认 restarting=false 的那次 ping，不会误把旧进程当成“已重启”。
        const deadline = Date.now() + 30000;
        while (Date.now() < deadline) {
            await new Promise(resolve => setTimeout(resolve, 500));
            try {
                const ping = await fetch('/api/ping', { cache: 'no-store' });
                if (!ping.ok) continue;
                const data = await ping.json().catch(() => null);
                if (data && data.restarting === false) {
                    this.showRestartOverlay('done');
                    setTimeout(() => window.location.reload(), 500);
                    return;
                }
            } catch (error) {
                // 服务器还没起来，继续等
            }
        }

        this.hideRestartOverlay();
        this._restarting = false;
        this.restartBtn.disabled = false;
        this.toast(i18n.getText('restart-timeout'), 'error', 9000);
    }

    // ------------------------------------------------------------------
    // 日志面板：把 yt-dlp 原始输出翻译成带解释的中文条目
    // ------------------------------------------------------------------

    /** 追加一段原始日志文本（可能包含多行，aria2 的 \r 也会被拆开） */
    appendLog(text, taskId) {
        const translator = window.LogTranslator;
        if (!translator) {
            this.logsContainer.textContent += text;
            return;
        }

        if (taskId && this.activeLogTask !== taskId) {
            this.activeLogTask = taskId;
        }

        const lines = translator.splitLines(text);
        let added = false;

        for (const line of lines) {
            // aria2 会输出大量只差一点点的进度行，用 seen 去重
            const entry = translator.translateLine(line);
            if (!entry) continue;

            if (entry.update) {
                // 刷新型：同一个 key 只保留一条，就地更新
                const key = (taskId || '') + ':' + entry.updateKey;
                const existing = this.logEntries.find(
                    e => e.updateKey === key && e.kind !== 'error'
                );
                if (existing) {
                    existing.percent = entry.progress;
                    existing.text = entry.text;
                    existing.detail = entry.detail;
                    existing.time = new Date().toLocaleTimeString();
                    this.patchLogEntry(existing);
                    continue;
                }
                entry.updateKey = key;
                entry.percent = entry.progress;
            }

            // 完全相同的行只保留一次，避免 aria2 刷屏
            const sig = entry.kind + '|' + entry.text + '|' + (entry.detail || '');
            if (this.logSeen.has(sig)) continue;
            this.logSeen.add(sig);

            entry.time = new Date().toLocaleTimeString();
            entry.taskId = taskId || '';
            this.logEntries.push(entry);
            this.appendLogEntry(entry);
            added = true;
        }

        // 防止日志无限增长
        if (this.logEntries.length > 4000) {
            this.logEntries.splice(0, 1000);
            this.logSeen.clear();
            this.renderAllLogs();
            return;
        }

        if (added || lines.length) {
            this.logsContainer.scrollTop = this.logsContainer.scrollHeight;
        }
    }

    /** 构造一个日志条目的 DOM */
    buildLogEntry(entry) {
        const el = document.createElement('div');
        el.className = 'log-entry log-' + (entry.kind || 'muted');
        if (entry.phase) el.dataset.phase = entry.phase;
        if (entry.updateKey) el.dataset.updateKey = entry.updateKey;

        const head = document.createElement('div');
        head.className = 'log-head';

        const time = document.createElement('span');
        time.className = 'log-time';
        time.textContent = entry.time || '';
        head.appendChild(time);

        const phase = document.createElement('span');
        phase.className = 'log-phase';
        const phases = window.LogTranslator ? window.LogTranslator.PHASES : {};
        phase.textContent = phases[entry.phase] || '';
        if (phase.textContent) head.appendChild(phase);

        const text = document.createElement('span');
        text.className = 'log-text';
        text.textContent = entry.text || '';
        head.appendChild(text);

        // 进度百分比徽章
        if (typeof entry.percent === 'number') {
            const badge = document.createElement('span');
            badge.className = 'log-badge';
            badge.textContent = entry.percent.toFixed(1) + '%';
            head.appendChild(badge);
        }

        el.appendChild(head);

        // 详情：文件名 / 速度 / 大小
        if (entry.detail) {
            const detail = document.createElement('div');
            detail.className = 'log-detail';
            detail.textContent = entry.detail;
            el.appendChild(detail);
        }

        // 解释：为什么会出现、要不要担心
        if (this.friendly !== false && entry.explain) {
            const explain = document.createElement('div');
            explain.className = 'log-explain';
            explain.textContent = '说明：' + entry.explain;
            el.appendChild(explain);
        }

        // 原始输出
        if (this.showRaw && entry.raw) {
            const raw = document.createElement('div');
            raw.className = 'log-raw';
            raw.textContent = entry.raw;
            el.appendChild(raw);
        }

        return el;
    }

    appendLogEntry(entry) {
        this.logsContainer.appendChild(this.buildLogEntry(entry));
    }

    /** 更新一条"刷新型"日志（进度、重试次数） */
    patchLogEntry(entry) {
        // 不用 querySelector + CSS.escape：updateKey 里含冒号/短横线，
        // 老浏览器对转义支持不一致，直接遍历更可靠。
        let existing = null;
        for (const child of this.logsContainer.children) {
            if (child.dataset && child.dataset.updateKey === entry.updateKey) {
                existing = child;
                break;
            }
        }
        if (!existing) {
            // 顺序问题：找不到就追加
            this.appendLogEntry(entry);
            return;
        }
        existing.replaceWith(this.buildLogEntry(entry));
    }

    renderAllLogs() {
        this.logsContainer.innerHTML = '';
        for (const entry of this.logEntries) {
            this.logsContainer.appendChild(this.buildLogEntry(entry));
        }
        this.logsContainer.scrollTop = this.logsContainer.scrollHeight;
    }

    clearLogs() {
        this.logEntries = [];
        this.logSeen.clear();
        this.logsContainer.innerHTML = '';
    }

    async copyLogs() {
        try {
            // 复制时附上原始输出，方便贴给别人排查
            const lines = this.logEntries.map(e => {
                const head = `[${e.time}] ${e.text}`;
                const parts = [head];
                if (e.detail) parts.push('    ' + e.detail);
                if (e.explain && this.friendly !== false) parts.push('    （说明：' + e.explain + '）');
                if (e.raw && e.raw !== e.text) parts.push('    raw: ' + e.raw);
                return parts.join('\n');
            });
            await navigator.clipboard.writeText(lines.join('\n'));
            this.toast(window.i18n.getText('logs-copied'), 'success');
        } catch (err) {
            console.error('Failed to copy logs:', err);
            // 退回原始文本复制
            try {
                await navigator.clipboard.writeText(this.logsContainer.innerText);
                this.toast(window.i18n.getText('logs-copied'), 'success');
            } catch (e) {
                this.toast(window.i18n.getText('copy-failed') + e.message, 'error');
            }
        }
    }
}

// 初始化应用
document.addEventListener('DOMContentLoaded', () => {
    window.i18n = new window.I18n();
    window.downloadManager = new DownloadManager();
    window.downloadManager.loadExistingDownloads();
});
