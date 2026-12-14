/**
 * YDUI 日志翻译器
 *
 * yt-dlp 的原始输出是英文的、带大量技术细节（format id、SABR、jsc:node…），
 * 而且 aria2 会用 \r 在同一行反复刷新进度条，看起来一团乱。
 *
 * 这个模块把每一行翻译成"人话"：给出中文解释、把专业名词说明白、
 * 把刷新型进度条折叠成一条可更新的进度，同时保留原始行供排查。
 */

(function () {
    'use strict';

    // 常见 format id 的通俗解释（YouTube / Bilibili）
    const FORMAT_HINTS = {
        // YouTube 视频
        '137': '1080p 高清画面',
        '136': '720p 画面',
        '135': '480p 画面',
        '134': '360p 画面',
        '133': '240p 画面',
        '160': '144p 画面',
        '248': '1080p VP9 画面',
        '247': '720p VP9 画面',
        '244': '480p VP9 画面',
        '399': '1080p AV1 画面',
        '398': '720p AV1 画面',
        '299': '1080p 60帧画面',
        '303': '1080p 60帧 VP9 画面',
        // YouTube 音频
        '140': '128kbps AAC 声音',
        '251': '128kbps Opus 声音',
        '250': '64kbps Opus 声音',
        '249': '48kbps Opus 声音',
        // Bilibili 视频
        '30080': '1080p AVC 画面',
        '30077': '1080p HEVC 画面',
        '100026': '1080p AV1 画面',
        '30064': '720p AVC 画面',
        '30066': '720p HEVC 画面',
        '100024': '720p AV1 画面',
        '30032': '480p AVC 画面',
        '30016': '360p AVC 画面',
        // Bilibili 音频
        '30280': '128kbps 声音',
        '30232': '64kbps 声音',
        '30216': '32kbps 声音'
    };

    function formatHint(id) {
        const key = String(id).trim();
        return FORMAT_HINTS[key] || null;
    }

    /** "137+140" -> "1080p 高清画面 + 128kbps AAC 声音" */
    function describeFormatIds(ids) {
        const parts = String(ids)
            .split('+')
            .map(function (x) { return x.trim(); })
            .filter(Boolean);
        if (!parts.length) return null;
        const described = parts.map(function (id) {
            const hint = formatHint(id);
            return hint ? hint + '（' + id + '）' : '编号 ' + id;
        });
        return described.length > 1
            ? described.join(' + ')
            : described[0];
    }

    // ---------------------------------------------------------------------
    // 匹配规则：从上到下第一条命中的生效
    // kind: info | success | warn | error | debug | muted
    // update: true 表示"刷新型"日志，同一 key 只保留一条并更新
    // ---------------------------------------------------------------------
    const RULES = [
        // ---------- 准备阶段 ----------
        {
            re: /^\[(\w+)\]\s+Extracting URL:\s*(\S+)/,
            build: function (m) {
                return { kind: 'info', phase: 'parse', text: '正在解析视频链接', detail: m[2] };
            }
        },
        {
            re: /^\[(\w+)\]\s+(\S+):\s*Downloading webpage/,
            build: function () {
                return { kind: 'info', phase: 'parse', text: '正在读取视频页面信息' };
            }
        },
        {
            re: /Downloading web embedded client config/,
            build: function () {
                return { kind: 'info', phase: 'parse', text: '正在获取播放器配置' };
            }
        },
        {
            re: /Downloading player ([\w\-]+)/,
            build: function (m) {
                return {
                    kind: 'info',
                    phase: 'parse',
                    text: '正在获取播放器脚本',
                    detail: '版本 ' + m[1],
                    explain: '网站用这段脚本来生成视频地址，属于正常步骤。'
                };
            }
        },
        {
            re: /Downloading .*player API JSON/,
            build: function () {
                return { kind: 'info', phase: 'parse', text: '正在获取播放器数据' };
            }
        },
        {
            re: /\[jsc:(\w+)\]\s*Solving JS challenges using (\w+)/,
            build: function (m) {
                return {
                    kind: 'info',
                    phase: 'parse',
                    text: '正在破解网站的防抓取校验',
                    detail: '使用 ' + m[2],
                    explain:
                        'YouTube 会要求算一道 JS 难题（叫 n challenge），算不过就只能看到封面图片。' +
                        '这里说明已经用 ' + m[2] + ' 成功处理，是正常且必要的一步，不用担心。'
                };
            }
        },
        {
            re: /Downloading m3u8 information/,
            build: function () {
                return { kind: 'info', phase: 'parse', text: '正在读取清晰度列表' };
            }
        },

        // ---------- 已选格式 ----------
        {
            re: /\[info\]\s*\S+:\s*Downloading (\d+) format\(s\):\s*(\S+)/,
            build: function (m) {
                const desc = describeFormatIds(m[2]);
                return {
                    kind: 'success',
                    phase: 'select',
                    text: '已选定要下载的格式',
                    detail: desc ? desc : m[2],
                    explain:
                        '网站把画面和声音分成两个文件提供，所以编号用 "+" 连接。' +
                        '两个都下完后会自动合并成一个 MP4。'
                };
            }
        },

        // ---------- 下载阶段 ----------
        {
            re: /^\[download\]\s*Destination:\s*(.+)$/,
            build: function (m) {
                const name = m[1].trim();
                const stream = /\.f(\d+)\.(\w+)$/.exec(name);
                let text = '开始下载文件';
                let detail = name;
                if (stream) {
                    const hint = formatHint(stream[1]);
                    const isAudio = /^(m4a|mp3|opus|aac)$/i.test(stream[2]);
                    text = '开始下载' + (isAudio ? '声音' : '画面') + '部分';
                    detail = (hint ? hint : '编号 ' + stream[1]) + ' → ' + name;
                }
                return { kind: 'info', phase: 'download', text: text, detail: detail };
            }
        },
        {
            re: /^\[download\]\s+([\d.]+)% of\s+([\d.]+)(\w+) at\s+(.+)$/,
            build: function (m) {
                return {
                    kind: 'info',
                    phase: 'download',
                    update: true,
                    updateKey: 'dl',
                    progress: parseFloat(m[1]),
                    text: '下载中 ' + m[1] + '%',
                    detail: '已下载 ' + m[1] + '%，共 ' + m[2] + m[3] + '，速度 ' + m[4].trim()
                };
            }
        },
        {
            re: /^\[download\]\s+100% of\s+([\d.]+)(\w+) in\s+(\S+) at\s+(.+)$/,
            build: function (m) {
                return {
                    kind: 'success',
                    phase: 'download',
                    text: '一个文件下载完成',
                    detail: m[1] + m[2] + '，用时 ' + m[3] + '，平均速度 ' + m[4].trim()
                };
            }
        },
        // aria2 进度行，形如 [#6c8c50 12MiB/13MiB(93%) CN:1 DL:1.3MiB]
        {
            re: /^\[#\w+\s+([\d.]+)(\w+)\/([\d.]+)(\w+)\((\d+)%\)(?:.*?CN:(\d+))?/,
            build: function (m) {
                const pct = m[5];
                const conns = m[6] ? '，' + m[6] + ' 个连接' : '';
                return {
                    kind: 'info',
                    phase: 'download',
                    update: true,
                    updateKey: 'dl',
                    progress: parseFloat(pct),
                    text: '下载中 ' + pct + '%',
                    detail: '已下载 ' + m[1] + m[2] + ' / ' + m[3] + m[4] + '（' + pct + '%）' + conns,
                    explain: '这是 Aria2 多线程下载器的进度。'
                };
            }
        },
        // aria2 刚开始时的空进度行：[#6c8c50 0B/0B CN:1 DL:0B]
        {
            re: /^\[#\w+\s+0B\/0B/,
            build: function () {
                return {
                    kind: 'info',
                    phase: 'download',
                    update: true,
                    updateKey: 'dl',
                    progress: 0,
                    text: '下载中 0%',
                    detail: '正在建立连接……'
                };
            }
        },

        // ---------- 合并阶段 ----------
        {
            re: /\[Merger\]\s*Merging formats into\s+"?(.+?)"?\s*$/,
            build: function (m) {
                return {
                    kind: 'info',
                    phase: 'merge',
                    text: '正在把画面和声音合并成一个视频',
                    detail: m[1],
                    explain: '合并由 ffmpeg 完成，画面和声音直接复制不重新编码，所以很快。'
                };
            }
        },
        {
            re: /^Deleting original file\s+(.+?)\s*\(pass -k to keep\)/,
            build: function (m) {
                return {
                    kind: 'muted',
                    phase: 'merge',
                    text: '清理临时的分片文件',
                    detail: m[1]
                };
            }
        },
        {
            re: /^\[ExtractAudio\]|Extracting audio/,
            build: function () {
                return { kind: 'info', phase: 'merge', text: '正在提取音频' };
            }
        },

        // ---------- 需要解释的警告 ----------
        {
            re: /External Downloader arguments given without specifying name/,
            build: function () {
                return {
                    kind: 'warn',
                    phase: 'download',
                    text: '下载器参数没有指定名称',
                    explain:
                        '这行只是提醒，不影响下载。它说明程序没写清楚这些参数是给 aria2c 的，' +
                        '于是默认当作 aria2c 参数使用。新版源码已修正为 aria2c:-x 8 …。'
                };
            }
        },
        {
            re: /SABR-only streaming experiment|formats have been skipped as they are missing a URL/,
            build: function () {
                return {
                    kind: 'warn',
                    phase: 'parse',
                    text: '网站限制了某个客户端的下载地址',
                    explain:
                        'YouTube 正在对 web_embedded 这个客户端的账号做实验，只给 SABR 流、不给直链。' +
                        '程序还有别的客户端可用，所以这一条不影响下载——' +
                        '只要上一步能看到 137/140 这类格式就说明没问题。'
                };
            }
        },
        {
            re: /Only images are available for download/,
            build: function () {
                return {
                    kind: 'error',
                    phase: 'parse',
                    text: '只找到了封面图片，没有找到视频',
                    explain:
                        '通常是因为缺少 JavaScript 运行时，导致防抓取校验没通过。' +
                        '确认 node.exe 或 Deno 和 yt-dlp.exe 在同一个文件夹里，并升级 yt-dlp。'
                };
            }
        },
        {
            re: /n challenge solving failed/,
            build: function () {
                return {
                    kind: 'error',
                    phase: 'parse',
                    text: '防抓取校验失败',
                    explain:
                        '需要 JavaScript 运行时来解这道难题。把 node.exe 放到 yt-dlp.exe 旁边，' +
                        '或在配置里加 --js-runtimes node。缺少它会导致只能下载到图片格式。'
                };
            }
        },
        {
            re: /Requested format is not available/,
            build: function () {
                return {
                    kind: 'error',
                    phase: 'select',
                    text: '网站没有提供你要的清晰度',
                    explain: '通常是上一步没拿到完整格式列表导致的，可先检查上面的警告。'
                };
            }
        },
        {
            re: /Some web_embedded client|player client .* is missing|Signature extraction failed/,
            build: function () {
                return {
                    kind: 'warn',
                    phase: 'parse',
                    text: '某个客户端的签名解析失败，已自动尝试其他客户端'
                };
            }
        },
        {
            re: /Got error:.*Retrying \((\d+)\/(\d+)\)/,
            build: function (m) {
                return {
                    kind: 'warn',
                    phase: 'download',
                    update: true,
                    updateKey: 'retry',
                    text: '网络中断，正在自动重试（' + m[1] + '/' + m[2] + '）',
                    explain: '断点会保留，重试时从已经下到的位置继续，不用从头再来。'
                };
            }
        },
        {
            re: /Resuming download at byte (\d+)/,
            build: function (m) {
                return {
                    kind: 'info',
                    phase: 'download',
                    text: '从断点续传',
                    detail: '从第 ' + Number(m[1]).toLocaleString() + ' 字节继续下载'
                };
            }
        },
        {
            re: /Sleeping ([\d.]+) seconds as required by the site/,
            build: function (m) {
                return {
                    kind: 'muted',
                    phase: 'download',
                    text: '按网站要求等待 ' + m[1] + ' 秒',
                    explain: '网站限制请求频率，等一会儿再下，属于正常限速，不是出错。'
                };
            }
        },
        {
            re: /\[fixup/i,
            build: function () { return { kind: 'debug', phase: 'merge', text: '修正文件容器信息' }; }
        },
        {
            re: /Deleting original file/i,
            build: function () { return { kind: 'muted', phase: 'merge', text: '清理临时文件' }; }
        },

        // ---------- 其它 ----------
        {
            re: /^ERROR:\s*(.*)$/,
            build: function (m) {
                return { kind: 'error', phase: 'error', text: '出错：' + m[1] };
            }
        },
        {
            re: /^WARNING:\s*(.*)$/,
            build: function (m) {
                return { kind: 'warn', phase: 'unknown', text: '提醒：' + m[1] };
            }
        },
        {
            re: /^\[debug\]\s*(.*)$/,
            build: function (m) {
                return { kind: 'debug', phase: 'unknown', text: '调试信息', detail: m[1] };
            }
        }
    ];

    // 阶段名称，用于分组显示
    const PHASES = {
        parse: '① 解析视频',
        select: '② 选择清晰度',
        download: '③ 下载文件',
        merge: '④ 合并成视频',
        error: '❌ 出错',
        unknown: '其它信息'
    };

    /**
     * 把文本切成行。aria2 用 \r 刷新进度，必须一起拆开。
     */
    function splitLines(text) {
        if (!text) return [];
        return String(text)
            .split(/\r\n|\r|\n/)
            .map(function (line) { return line.replace(/\u001b\[[0-9;]*[A-Za-z]/g, ''); })
            .filter(function (line) { return line.trim() !== ''; })
            // aria2 会输出大量空白填充，去掉纯空白内容
            .filter(function (line) { return !/^\s*$/.test(line); });
    }

    /**
     * 翻译一行。返回 null 表示这行可以忽略（纯噪音）。
     */
    function translateLine(rawLine) {
        const line = rawLine.trim();
        if (!line) return null;

        // 日志文件头（# task: / # url: …）不是下载输出，直接忽略
        if (/^#\s*(YDUI download log|task:|url:|state:|progress:|captured:)/.test(line)) {
            return null;
        }

        // 后端加的 "Error: " 前缀在此剥离，便于匹配
        const cleaned = line.replace(/^Error:\s+/, '');

        for (let i = 0; i < RULES.length; i++) {
            const rule = RULES[i];
            const m = cleaned.match(rule.re);
            if (m) {
                const result = rule.build(m, cleaned);
                result.raw = line;
                return result;
            }
        }

        // 未匹配：保留原文，标记为"原始输出"
        return {
            kind: 'muted',
            phase: 'unknown',
            text: cleaned.length > 160 ? cleaned.slice(0, 157) + '…' : cleaned,
            raw: line
        };
    }

    window.LogTranslator = {
        splitLines: splitLines,
        translateLine: translateLine,
        PHASES: PHASES,
        formatHint: formatHint
    };
})();
