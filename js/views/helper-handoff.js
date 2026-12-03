import { supabase } from '../supabase.js';
import { getSession } from '../auth.js';
import { getSortedBuildings } from '../data.js';
import { currentModeBuildingIdSet } from '../utils/modeFilter.js';
import { escapeHtml as esc } from '../utils/escape.js';
import { openModal } from '../utils/ui.js';

const TABLE = 'helper_handoff_posts';
const PAGE_SIZE = 30;
const TAIPEI_TIME = new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
    weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});
const CHAT_DAY = new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei', year: 'numeric', month: 'long', day: 'numeric'
});
const CHAT_TIME = new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});
const TYPES = {
    handoff: { label: '交代事項', icon: 'ph-chats-circle' },
    viewing: { label: '看房安排', icon: 'ph-calendar-check' }
};

function buildingsForBoard() {
    const allowed = currentModeBuildingIdSet('cohousing');
    return getSortedBuildings().filter(building => allowed.has(building.id));
}

function buildingOptions(buildings, placeholder) {
    return `<option value="">${placeholder}</option>` + buildings.map(building =>
        `<option value="${esc(building.id)}">${esc(building.name)}</option>`
    ).join('');
}

function handoffDate(value) {
    return new Date(value.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00'));
}

function timeLabel(value) {
    const date = handoffDate(value);
    return Number.isNaN(date.getTime()) ? value : TAIPEI_TIME.format(date);
}

function composeHtml(kind, buildings) {
    const viewing = kind === 'viewing';
    return `<form class="handoff-compose" data-handoff-compose aria-label="${viewing ? '新增看房' : '新增留言'}" ${viewing ? 'hidden' : ''}>
            <fieldset>
                ${viewing ? `<label>館別 <select name="building" required>${buildingOptions(buildings, '選擇館別')}</select></label>
                <div class="handoff-fields">
                    <label>看房日期 <input type="date" name="date" required></label>
                    <label>看房時間（台灣） <input type="time" name="time" required></label>
                </div>` : ''}
                <div class="handoff-compose-row">
                    ${viewing ? `
                        <textarea name="body" rows="2" maxlength="500" aria-label="看房備註（選填）" placeholder="備註（選填）"></textarea>
                        <button type="submit" class="btn btn-primary"><i class="ph ph-calendar-plus" aria-hidden="true"></i> 發布安排</button>
                    ` : `
                        <textarea name="body" rows="1" maxlength="500" required enterkeyhint="send" aria-label="留言內容" placeholder="輸入訊息…"></textarea>
                        <button type="submit" class="btn handoff-chat-send" aria-label="送出留言" title="送出留言">
                            <i class="ph-fill ph-paper-plane-right" aria-hidden="true"></i>
                        </button>
                    `}
                </div>
            </fieldset>
            <p class="handoff-feedback" data-handoff-feedback role="status" hidden></p>
        </form>`;
}

function panelHtml(kind, buildings) {
    const type = TYPES[kind];
    const viewing = kind === 'viewing';
    const canSchedule = buildings.length && window.__currentRole === 'owner';
    const pagination = `<div class="handoff-pagination" data-handoff-pagination hidden>
        <button type="button" data-handoff-latest hidden>回到最新</button>
        <button type="button" data-handoff-older hidden>${viewing ? '更早紀錄' : '查看更早訊息'}</button>
    </div>`;
    return `<section class="handoff-panel is-${kind}" id="handoff-panel-${kind}" data-handoff-panel="${kind}"
            role="tabpanel" aria-labelledby="handoff-tab-${kind}" ${viewing ? 'hidden' : ''}>
        ${viewing && canSchedule ? `<div class="handoff-viewing-actions">
            <button type="button" class="btn btn-outline" data-handoff-open-compose aria-expanded="false">
                <i class="ph ph-plus" aria-hidden="true"></i> <span>新增看房</span>
            </button>
        </div>${composeHtml(kind, buildings)}` : ''}
        ${viewing ? '' : pagination}
        <div class="handoff-feed" data-handoff-feed role="region" aria-label="${type.label}紀錄" tabindex="0"></div>
        ${viewing ? pagination : composeHtml(kind, buildings)}
    </section>`;
}

function renderHandoffBoard() {
    const buildings = buildingsForBoard();
    return `<section class="handoff-board" data-handoff-board aria-label="留言板">
        <div class="handoff-toolbar">
            <div class="handoff-tabs" role="tablist" aria-label="留言板分類">
                ${Object.entries(TYPES).map(([kind, type]) => `
                    <button type="button" class="handoff-tab is-${kind}" role="tab" id="handoff-tab-${kind}"
                        aria-controls="handoff-panel-${kind}" aria-selected="${kind === 'handoff'}"
                        tabindex="${kind === 'handoff' ? '0' : '-1'}" data-handoff-tab="${kind}">
                        <i class="ph ${type.icon}" aria-hidden="true"></i> ${type.label}
                    </button>`).join('')}
            </div>
            <div class="handoff-tools">
                <select data-handoff-building-filter aria-label="篩選館別" hidden>${buildingOptions(buildings, '全部館別')}</select>
                <button type="button" class="btn btn-outline btn-icon" data-handoff-refresh aria-label="重新整理留言板" title="重新整理留言板">
                    <i class="ph ph-arrow-clockwise" aria-hidden="true"></i>
                </button>
            </div>
        </div>
        ${panelHtml('handoff', buildings)}
        ${panelHtml('viewing', buildings)}
    </section>`;
}

function appointmentHtml(post, buildingName) {
    const date = handoffDate(post.viewing_at);
    const parts = Number.isNaN(date.getTime()) ? null : Object.fromEntries(
        TAIPEI_TIME.formatToParts(date).map(part => [part.type, part.value])
    );
    const stamp = parts ? `<time class="handoff-date-stamp" datetime="${esc(post.viewing_at)}"
            aria-label="${esc(TAIPEI_TIME.format(date))}" title="${parts.year} 年">
            <span>${Number(parts.month)} 月</span><strong>${parts.day}</strong><span>${esc(parts.weekday)}</span>
        </time>` : '';
    return `<li class="handoff-event">
        ${stamp}
        <article class="handoff-event-content">
            <div class="handoff-event-heading">
                <strong>${esc(buildingName)}</strong>
                <span class="handoff-event-hour"><i class="ph ph-clock" aria-hidden="true"></i>
                    ${parts ? `${parts.hour}:${parts.minute}` : esc(post.viewing_at)}</span>
            </div>
            ${post.body ? `<p class="handoff-post-text">${esc(post.body)}</p>` : ''}
            <small class="handoff-event-author" title="發布於 ${esc(timeLabel(post.posted_at))}">${esc(post.author_name)} 安排</small>
        </article>
    </li>`;
}

function chatMessageHtml(post, buildingName, viewerId, date) {
    const isMine = !!viewerId && post.author_id === viewerId;
    const clock = Number.isNaN(date.getTime()) ? post.posted_at : CHAT_TIME.format(date);
    return `<li class="handoff-post${isMine ? ' is-mine' : ''}">
        ${isMine ? '' : `<span class="handoff-post-avatar" aria-hidden="true">${esc(Array.from(post.author_name)[0] || '•')}</span>`}
        <article class="handoff-post-content" ${isMine ? 'aria-label="我的訊息"' : ''}>
            ${isMine && !post.building_id ? '' : `<header class="handoff-post-meta">
                ${isMine ? '' : `
                <strong>${esc(post.author_name)}</strong>
                `}
                ${post.building_id ? `<span class="handoff-building-tag">${esc(buildingName)}</span>` : ''}
            </header>`}
            <div class="handoff-bubble-line">
                <p class="handoff-post-text handoff-chat-bubble">${esc(post.body)}</p>
                <time class="handoff-chat-time" datetime="${esc(post.posted_at)}" title="${esc(timeLabel(post.posted_at))}">${esc(clock)}</time>
            </div>
        </article>
    </li>`;
}

function chatListHtml(posts, buildings, viewerId) {
    const today = CHAT_DAY.format(new Date());
    let previousDay = null;
    const messages = [...posts].reverse().map(post => {
        const date = handoffDate(post.posted_at);
        const day = Number.isNaN(date.getTime()) ? '' : CHAT_DAY.format(date);
        const label = day === today ? '今天' : day;
        const divider = day && day !== previousDay ? `<li class="handoff-chat-day"><span>${esc(label)}</span></li>` : '';
        previousDay = day;
        return divider + chatMessageHtml(post, buildings.get(post.building_id) || '館別', viewerId, date);
    });
    return `<ol class="handoff-conversation">${messages.join('')}</ol>`;
}

function initPanel(panel, buildings, buildingFilter, viewer) {
    const kind = panel.dataset.handoffPanel;
    const isChat = kind === 'handoff';
    const feed = panel.querySelector('[data-handoff-feed]');
    const pagination = panel.querySelector('[data-handoff-pagination]');
    const latestButton = panel.querySelector('[data-handoff-latest]');
    const olderButton = panel.querySelector('[data-handoff-older]');
    const form = panel.querySelector('[data-handoff-compose]');
    let nextPost = null;
    let cursor = null;
    let requestId = 0;
    let disposed = false;
    let scrollPending = false;

    function scrollToLatest() {
        scrollPending = panel.hidden;
        if (!scrollPending) feed.scrollTop = feed.scrollHeight;
    }

    async function loadPosts(before = null, { quiet = false } = {}) {
        if (disposed) return;
        const token = ++requestId;
        cursor = before;
        if (!quiet) {
            feed.setAttribute('aria-busy', 'true');
            feed.innerHTML = '<p class="handoff-empty">載入中…</p>';
            pagination.hidden = true;
        }
        let query = supabase.from(TABLE).select('id,building_id,kind,body,viewing_at,author_id,author_name,posted_at')
            .eq('kind', kind)
            .order('posted_at', { ascending: false }).order('id', { ascending: false }).limit(PAGE_SIZE + 1);
        if (buildingFilter?.value) query = query.eq('building_id', buildingFilter.value);
        if (before) query = query.or(`posted_at.lt.${before.posted_at},and(posted_at.eq.${before.posted_at},id.lt.${before.id})`);

        const [{ data, error }, viewerId] = await Promise.all([query, isChat ? viewer : null]);
        if (disposed || token !== requestId) return;
        const posts = (data || []).slice(0, PAGE_SIZE);
        nextPost = !error && data?.length > PAGE_SIZE ? posts.at(-1) : null;
        feed.removeAttribute('aria-busy');
        if (error) {
            feed.innerHTML = '<p class="handoff-empty is-error">無法載入，請重新整理留言板。</p>';
        } else if (posts.length) {
            if (isChat) {
                const scrollTop = feed.scrollTop;
                const atLatest = feed.scrollHeight - feed.clientHeight - scrollTop < 42;
                feed.innerHTML = chatListHtml(posts, buildings, viewerId);
                if (!quiet || atLatest) scrollToLatest();
                else feed.scrollTop = scrollTop;
            } else {
                feed.innerHTML = `<ol>${posts.map(post => appointmentHtml(post, buildings.get(post.building_id) || '館別')).join('')}</ol>`;
                if (!quiet) feed.scrollTop = 0;
            }
        } else {
            const empty = kind === 'handoff' ? '目前沒有交代事項。'
                : buildings.size ? '目前沒有看房安排。' : '目前沒有授權館別。';
            feed.innerHTML = `<p class="handoff-empty">${empty}</p>`;
        }
        latestButton.hidden = !cursor;
        olderButton.hidden = !nextPost;
        pagination.hidden = latestButton.hidden && olderButton.hidden;
    }

    latestButton.addEventListener('click', () => void loadPosts());
    olderButton.addEventListener('click', () => void loadPosts(nextPost));
    if (form) bindComposer(form, panel.querySelector('[data-handoff-open-compose]'), kind, buildings, buildingFilter, loadPosts);
    return {
        loadPosts,
        refresh() { if (!cursor) void loadPosts(null, { quiet: true }); },
        show() { if (scrollPending) scrollToLatest(); },
        dispose() { disposed = true; }
    };
}

function bindComposer(form, toggle, kind, buildings, buildingFilter, loadPosts) {
    const viewing = kind === 'viewing';
    const { building, date, time, body } = form.elements;
    const fields = form.querySelector('fieldset');
    const feedback = form.querySelector('[data-handoff-feedback]');
    if (building && buildings.size === 1) building.value = buildings.keys().next().value;
    let draftId = null;

    function setFeedback(message, error = false) {
        feedback.textContent = message;
        feedback.classList.toggle('is-error', error);
        feedback.hidden = !message;
    }

    toggle?.addEventListener('click', () => {
        form.hidden = !form.hidden;
        toggle.setAttribute('aria-expanded', String(!form.hidden));
        toggle.querySelector('span').textContent = form.hidden ? '新增看房' : '收起表單';
        toggle.querySelector('i').className = form.hidden ? 'ph ph-plus' : 'ph ph-minus';
        if (!form.hidden) building.focus();
    });
    form.addEventListener('input', () => {
        draftId = null;
        setFeedback('');
    });
    if (!viewing) body.addEventListener('keydown', event => {
        if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey
            || event.isComposing || event.keyCode === 229) return;
        event.preventDefault();
        if (body.value.trim() && !fields.disabled) form.requestSubmit();
    });
    form.addEventListener('submit', async event => {
        event.preventDefault();
        if (fields.disabled) return;
        const message = body.value.trim();
        if (!viewing && !message) {
            setFeedback('請輸入留言內容。', true);
            body.focus();
            return;
        }

        const id = draftId ??= crypto.randomUUID();
        const buildingId = building?.value ?? null;
        const wasTyping = document.activeElement === body;
        fields.disabled = true;
        setFeedback('正在發送…');
        const { error } = await supabase.from(TABLE).upsert({
            id,
            kind,
            building_id: buildingId,
            body: message,
            viewing_at: viewing ? `${date.value}T${time.value}:00+08:00` : null
        }, { onConflict: 'id', ignoreDuplicates: true });
        if (!form.isConnected) return;
        fields.disabled = false;
        if (wasTyping && !form.closest('[hidden]') && document.activeElement === document.body) {
            body.focus({ preventScroll: true });
        }
        if (error) {
            setFeedback('發送失敗，內容已保留。請再試一次。', true);
            return;
        }

        body.value = '';
        if (viewing) {
            date.value = '';
            time.value = '';
        }
        draftId = null;
        setFeedback('已發送。');
        if (buildingFilter?.value && buildingFilter.value !== buildingId) {
            buildingFilter.value = '';
            buildingFilter.dispatchEvent(new Event('change'));
        } else {
            void loadPosts();
        }
    });
}

function initHandoffBoard(scope) {
    const board = scope.querySelector('[data-handoff-board]');
    if (!board) return;
    const buildings = new Map(buildingsForBoard().map(building => [building.id, building.name]));
    const buildingFilter = board.querySelector('[data-handoff-building-filter]');
    const tablist = board.querySelector('.handoff-tabs');
    const tabs = [...tablist.querySelectorAll('[data-handoff-tab]')];
    const panels = [...board.querySelectorAll('[data-handoff-panel]')];
    const viewingPanel = panels.find(panel => panel.dataset.handoffPanel === 'viewing');
    const viewer = getSession().then(session => session?.user?.id || null).catch(() => null);
    const views = panels.map(panel => initPanel(panel, buildings, panel === viewingPanel ? buildingFilter : null, viewer));
    const loadAll = () => views.forEach(view => void view.loadPosts());
    function selectTab(index, focus = false) {
        tabs.forEach((tab, tabIndex) => {
            const active = tabIndex === index;
            tab.setAttribute('aria-selected', String(active));
            tab.tabIndex = active ? 0 : -1;
            panels[tabIndex].hidden = !active;
        });
        buildingFilter.hidden = panels[index] !== viewingPanel;
        views[index].show();
        if (focus) tabs[index].focus();
    }
    tabs.forEach((tab, index) => tab.addEventListener('click', () => selectTab(index)));
    tablist.addEventListener('keydown', event => {
        const current = tabs.indexOf(event.target);
        if (current < 0) return;
        const indexes = { ArrowRight: (current + 1) % tabs.length, ArrowLeft: (current + tabs.length - 1) % tabs.length, Home: 0, End: tabs.length - 1 };
        if (!Object.hasOwn(indexes, event.key)) return;
        event.preventDefault();
        selectTab(indexes[event.key], true);
    });
    let refreshTimer = null;
    const queueRefresh = () => {
        window.clearTimeout(refreshTimer);
        refreshTimer = window.setTimeout(() => views.forEach(view => view.refresh()), 250);
    };
    buildingFilter.addEventListener('change', () => void views[panels.indexOf(viewingPanel)].loadPosts());
    board.querySelector('[data-handoff-refresh]').addEventListener('click', loadAll);
    loadAll();
    const channel = supabase.channel(`helper-handoff-${crypto.randomUUID()}`)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: TABLE }, queueRefresh)
        .subscribe(status => { if (status === 'SUBSCRIBED') queueRefresh(); });
    window.addEventListener('focus', queueRefresh);
    return () => {
        views.forEach(view => view.dispose());
        window.clearTimeout(refreshTimer);
        window.removeEventListener('focus', queueRefresh);
        void supabase.removeChannel(channel);
    };
}

export function renderHandoffLauncher() {
    return `<button type="button" class="helper-duty-link helper-handoff-launcher" data-open-handoff aria-haspopup="dialog" aria-expanded="false">
        <span><i class="ph ph-chats-circle" aria-hidden="true"></i><strong>留言板</strong></span>
    </button>`;
}

export function initHandoffLauncher(scope, { openOnMount = false } = {}) {
    const launcher = scope.querySelector('[data-open-handoff]');
    const desktopLauncher = launcher.cloneNode(true);
    desktopLauncher.classList.replace('helper-duty-link', 'helper-handoff-dock-button');
    desktopLauncher.classList.remove('helper-handoff-launcher');
    desktopLauncher.removeAttribute('data-open-handoff');
    document.body.append(desktopLauncher);
    const mobile = window.matchMedia('(max-width: 600px)');
    let closeBoard = null;

    function setExpanded(expanded) {
        launcher.setAttribute('aria-expanded', String(expanded));
        desktopLauncher.setAttribute('aria-expanded', String(expanded));
    }

    function toggleBoard() {
        if (closeBoard) {
            closeBoard();
            return;
        }
        setExpanded(true);
        let stop;
        let syncDialogMode;
        const modal = openModal({
            title: '<span class="handoff-dialog-title" id="helper-handoff-title"><i class="ph ph-chats-circle" aria-hidden="true"></i>留言板</span>',
            bodyHtml: renderHandoffBoard(),
            maxWidth: 832,
            onMount(overlay) {
                overlay.classList.add('handoff-dock-overlay');
                const dialog = overlay.querySelector('.modal-content');
                dialog.setAttribute('role', 'dialog');
                dialog.setAttribute('aria-labelledby', 'helper-handoff-title');
                dialog.classList.add('handoff-dialog');
                syncDialogMode = () => dialog.setAttribute('aria-modal', String(mobile.matches));
                syncDialogMode();
                mobile.addEventListener('change', syncDialogMode);
                overlay.querySelector('.modal-body').classList.add('handoff-modal-body');
                const closeButton = overlay.querySelector('.modal-close');
                closeButton.setAttribute('aria-label', '關閉留言板');
                closeButton.focus();
                stop = initHandoffBoard(overlay);
            },
            onClose() {
                releaseBoard();
                setExpanded(false);
                closeBoard = null;
                const target = mobile.matches ? launcher : desktopLauncher;
                if (target.isConnected) target.focus({ preventScroll: true });
            }
        });
        function releaseBoard() {
            stop?.();
            stop = null;
            if (syncDialogMode) mobile.removeEventListener('change', syncDialogMode);
        }
        closeBoard = () => {
            releaseBoard();
            if (!modal.overlay.classList.contains('is-closing')) modal.close();
        };
    }

    launcher.addEventListener('click', toggleBoard);
    desktopLauncher.addEventListener('click', toggleBoard);
    if (openOnMount) toggleBoard();
    return () => {
        launcher.removeEventListener('click', toggleBoard);
        desktopLauncher.remove();
        closeBoard?.();
    };
}
