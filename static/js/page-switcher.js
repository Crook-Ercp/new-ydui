/**
 * 界面切换坞：在所有页面共用，注入一个左下角的小按钮，
 * 点开可以在四个界面之间跳转（每个界面是一份独立的 HTML）。
 *
 * 当前页面由 <html data-page="..."> 标记。
 */
(function () {
    const PAGES = [
        {
            id: 'classic',
            href: '/',
            swatch: 'linear-gradient(135deg, #8b5cf6, #e0567f)'
        },
        {
            id: 'focus',
            href: '/focus.html',
            swatch: 'linear-gradient(135deg, #2f7d5b, #c98a3a)'
        },
        {
            id: 'console',
            href: '/console.html',
            swatch: 'linear-gradient(135deg, #1f8a4c, #d97706)'
        },
        {
            id: 'aurora',
            href: '/aurora.html',
            swatch: 'linear-gradient(135deg, #6d5cf6, #38bdf8)'
        }
    ];

    const ICON = `
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor"
             stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="13.5" cy="6.5" r="2.5"/>
            <circle cx="17.5" cy="13" r="2.5"/>
            <circle cx="8.5" cy="14.5" r="2.5"/>
            <path d="M12 2a10 10 0 1 0 0 20c1.4 0 2-1 2-2 0-1.6-1.4-2-1.4-3.5 0-1.2 1-2 2.4-2H17a5 5 0 0 0 5-5c0-4.1-4.5-7.5-10-7.5z"/>
        </svg>`;

    const currentId = document.documentElement.getAttribute('data-page') || 'classic';

    function text(key, fallback) {
        return window.i18n ? window.i18n.getText(key) : fallback;
    }

    function build() {
        const dock = document.createElement('div');
        dock.className = 'page-dock';

        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'page-dock-toggle';
        toggle.setAttribute('aria-haspopup', 'menu');
        toggle.setAttribute('aria-expanded', 'false');

        const menu = document.createElement('div');
        menu.className = 'page-dock-menu';
        menu.setAttribute('role', 'menu');
        menu.hidden = true;

        PAGES.forEach(page => {
            const item = document.createElement('a');
            item.className = 'page-dock-item';
            item.href = page.href;
            item.setAttribute('role', 'menuitem');
            if (page.id === currentId) item.setAttribute('aria-current', 'page');

            const swatch = document.createElement('span');
            swatch.className = 'page-dock-swatch';
            swatch.style.background = page.swatch;

            const name = document.createElement('span');
            name.textContent = text('dock-' + page.id, page.id);

            const desc = document.createElement('small');
            desc.textContent = text('dock-' + page.id + '-desc', '');

            item.append(swatch, name, desc);
            menu.appendChild(item);
        });

        const current = PAGES.find(page => page.id === currentId) || PAGES[0];
        toggle.innerHTML = ICON;
        const label = document.createElement('span');
        label.textContent = text('dock-pages', '界面');
        const currentName = document.createElement('span');
        currentName.className = 'page-dock-current';
        currentName.textContent = text('dock-' + current.id, current.id);
        toggle.append(label, currentName);

        const setOpen = open => {
            menu.hidden = !open;
            toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
        };

        toggle.addEventListener('click', () => setOpen(menu.hidden));

        document.addEventListener('mousedown', event => {
            if (menu.hidden || dock.contains(event.target)) return;
            setOpen(false);
        });

        document.addEventListener('keydown', event => {
            if (event.key === 'Escape' && !menu.hidden) {
                setOpen(false);
                toggle.focus();
            }
        });

        dock.append(toggle, menu);
        return dock;
    }

    let dock = null;

    /** 语言切换后重画，保证按钮文案跟着变 */
    window.renderPageDock = function () {
        const next = build();
        if (dock && dock.parentNode) dock.parentNode.replaceChild(next, dock);
        else document.body.appendChild(next);
        dock = next;
    };

    // 文案来自 i18n，而 i18n 实例在 DOMContentLoaded 里创建，所以等那一刻再画
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => window.renderPageDock());
    } else {
        window.renderPageDock();
    }
})();
