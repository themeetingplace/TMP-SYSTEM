// 區間選擇器 — 報表頁頂部用
// 預設區間立即套用；自訂區間選完結束日期才套用。

import { RANGE_PRESETS, applyRangePreset, reportState } from '../views/report-state.js';

export function renderRangePicker(state = reportState, presets = RANGE_PRESETS) {
    const r = state.viewRange;
    const presetLabel = (presets.find(p => p.key === r.preset)?.label) || '自訂區間';
    return `
        <div class="range-picker">
            <div class="range-picker-presets">
                <i class="ph ph-calendar-blank range-picker-icon"></i>
                <div class="range-picker-preset-trigger" data-action="open-presets" tabindex="0">
                    <span class="rp-preset-label">${presetLabel}</span>
                    <i class="ph ph-caret-down"></i>
                </div>
                <div class="range-picker-preset-panel" hidden>
                    ${presets.map(p => `
                        <button type="button" class="rp-preset-option ${p.key === r.preset ? 'is-active' : ''}" data-preset="${p.key}">
                            ${p.label}
                        </button>
                    `).join('')}
                </div>
            </div>
            <div class="range-picker-dates">
                <input type="date" class="rp-date" data-rp-input="start" aria-label="起始日期" value="${r.start}">
                <span class="rp-sep">~</span>
                <input type="date" class="rp-date" data-rp-input="end" aria-label="結束日期" placeholder="請選結束日期" min="${r.start}" value="${r.end}">
            </div>
        </div>
    `;
}

// 全域只註冊一次的「點外面關閉」(避免 refreshView 後 listener 累積 + 卡舊 DOM)
let _globalDocClickInitialized = false;
function initGlobalDocClick() {
    if (_globalDocClickInitialized) return;
    _globalDocClickInitialized = true;
    document.addEventListener('click', (e) => {
        document.querySelectorAll('.range-picker').forEach(picker => {
            const panel = picker.querySelector('.range-picker-preset-panel');
            if (!panel || panel.hidden) return;
            if (!picker.contains(e.target)) panel.hidden = true;
        });
    });
    // 也讓 Esc 關
    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        document.querySelectorAll('.range-picker-preset-panel').forEach(p => p.hidden = true);
    });
}

// 套 Flatpickr 在 range picker 的兩個 date input 上 (跟其他表單 date input 一致的視覺)
function attachFlatpickr(input, onChange, minDate) {
    if (typeof window.flatpickr !== 'function') {
        input.addEventListener('change', onChange);
        return null;
    }
    const baseLocale = window.flatpickr.l10ns?.zh_tw || {};
    const tightLocale = {
        ...baseLocale,
        weekdays: {
            shorthand: ['日', '一', '二', '三', '四', '五', '六'],
            longhand: ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']
        },
        months: {
            shorthand: ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'],
            longhand: ['一月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月']
        },
        firstDayOfWeek: 1
    };
    return window.flatpickr(input, {
        locale: tightLocale,
        dateFormat: 'Y-m-d',
        allowInput: true,
        disableMobile: true,
        position: 'auto',
        monthSelectorType: 'static',
        minDate,
        onChange
    });
}

// 綁定事件 — 區間改變時呼叫 onChange()
export function initRangePicker(scope, onChange, state = reportState, presets = RANGE_PRESETS) {
    initGlobalDocClick();
    const root = scope.querySelector('.range-picker');
    if (!root) return;
    const trigger = root.querySelector('[data-action="open-presets"]');
    const panel = root.querySelector('.range-picker-preset-panel');
    const startInput = root.querySelector('[data-rp-input="start"]');
    const endInput = root.querySelector('[data-rp-input="end"]');

    // 開 / 關 panel
    trigger?.addEventListener('click', (e) => {
        e.stopPropagation();
        document.querySelectorAll('.range-picker-preset-panel').forEach(p => {
            if (p !== panel) p.hidden = true;
        });
        panel.hidden = !panel.hidden;
    });

    // 預設選項 click
    panel.querySelectorAll('.rp-preset-option').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const key = btn.dataset.preset;
            applyRangePreset(key, state, presets);
            panel.hidden = true;
            onChange?.();
        });
    });

    let draftStart = startInput.value;
    const endPicker = attachFlatpickr(endInput, () => {
        const start = startInput.value;
        const end = endInput.value;
        if (!start || !end || end < start) return;
        if (state.viewRange.start === start && state.viewRange.end === end) return;
        state.viewRange = { start, end, preset: 'custom' };
        // 等日期選擇器完成本次事件，再卸載舊的輸入欄位。
        queueMicrotask(() => { if (root.isConnected) onChange?.(); });
    }, draftStart);

    const startPicker = attachFlatpickr(startInput, () => {
        if (startInput.value === draftStart) return;
        draftStart = startInput.value;
        // 清掉上一個結束日期，讓使用者重新確認區間。
        if (endPicker) {
            endPicker.clear(false);
            endPicker.set('minDate', draftStart || undefined);
            endPicker.jumpToDate(draftStart || undefined);
        }
        endInput.value = '';
        endInput.min = draftStart;
    });

    return () => {
        startPicker?.destroy();
        endPicker?.destroy();
    };
}
