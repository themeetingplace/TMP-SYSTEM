// 共用 UI 元件：modal、form、toast、confirm
//
// 使用範例：
//   openFormModal({
//     title: '新增物件',
//     fields: [
//       { name: 'name', label: '物件名稱', type: 'text', required: true },
//       { name: 'rent', label: '租金', type: 'number', required: true },
//       { name: 'status', label: '狀態', type: 'select', options: ['已出租','待租','待簽約'], value: '待租' }
//     ],
//     submitLabel: '建立',
//     onSubmit: (values) => { ... }
//   });

// modal 堆疊：支援 modal 內再開 modal
const modalStack = [];

export function openModal({ title, bodyHtml, footerHtml = '', maxWidth = 600, onMount, onClose, lockOutsideClose = false }) {
    // 開新 modal 前，先清掉孤兒下拉面板（穩定 portal 狀態）
    sweepOrphanSelectPanels();

    const depth = modalStack.length;
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.style.zIndex = String(1000 + depth * 20);
    overlay.innerHTML = `
        <div class="modal-content" style="max-width: ${maxWidth}px;">
            <div class="modal-header">
                <h3>${title}</h3>
                <button class="modal-close" type="button">&times;</button>
            </div>
            <div class="modal-body">${bodyHtml}</div>
            ${footerHtml ? `<div class="modal-footer">${footerHtml}</div>` : ''}
        </div>
    `;
    document.body.appendChild(overlay);
    modalStack.push(overlay);

    function close() {
        const idx = modalStack.indexOf(overlay);
        if (idx >= 0) modalStack.splice(idx, 1);
        // QW-AP7: modal 退場動畫 (對稱於進場 modalOverlayIn / modalContentIn)
        overlay.classList.add('is-closing');
        document.removeEventListener('keydown', escClose);
        setTimeout(() => {
            overlay.remove();
            sweepOrphanSelectPanels();
            if (onClose) onClose();
        }, 180);
    }

    overlay.querySelector('.modal-close').addEventListener('click', close);

    // 編輯類 modal：點外面 / Esc 不關閉，改用震動動畫提醒「請按 X 或 取消」
    function shakeContent() {
        const content = overlay.querySelector('.modal-content');
        if (!content) return;
        content.classList.remove('modal-shake');
        // 強迫 reflow 讓 animation 可重播
        void content.offsetWidth;
        content.classList.add('modal-shake');
    }

    overlay.addEventListener('click', e => {
        if (e.target !== overlay) return;
        if (lockOutsideClose) { shakeContent(); return; }
        close();
    });

    function escClose(e) {
        if (e.key !== 'Escape') return;
        // 只有最上層 modal 響應 Esc
        if (modalStack[modalStack.length - 1] !== overlay) return;
        if (lockOutsideClose) { shakeContent(); return; }
        close();
    }
    document.addEventListener('keydown', escClose);

    if (onMount) onMount(overlay, close);

    // T3R-#7: 手機軟鍵盤彈起時動態縮 modal 高度，讓 footer / submit 按鈕仍在視野內
    attachKeyboardAdjustment(overlay);

    // P1 mobile follow-up #4: 鍵盤彈出後把焦點 input 捲到 modal-body 可見區
    // iOS Safari modal-body 是 overflow-y: auto，但鍵盤動畫期間 focus 觸發的 native scrollIntoView
    // 會嘗試捲整個 page (而 page 沒法捲)，所以要顯式捲 modal-body 容器
    const body = overlay.querySelector('.modal-body');
    if (body) {
        overlay.addEventListener('focusin', e => {
            const target = e.target;
            if (!target || !target.matches) return;
            if (!target.matches('input, textarea, select, [contenteditable="true"]')) return;
            // 等鍵盤彈出動畫 (~300ms iOS) + visualViewport resize 觸發
            setTimeout(() => {
                if (!body.contains(target)) return;
                target.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }, 320);
        });
    }

    return { overlay, close };
}

// === Modal 在手機軟鍵盤彈起時自動調整 ===
// iOS Safari + Android Chrome 都支援 visualViewport API
function attachKeyboardAdjustment(overlay) {
    if (!window.visualViewport) return;
    const content = overlay.querySelector('.modal-content');
    if (!content) return;

    const onResize = () => {
        if (!document.body.contains(overlay)) {
            window.visualViewport.removeEventListener('resize', onResize);
            window.visualViewport.removeEventListener('scroll', onResize);
            return;
        }
        // 只在小螢幕 (bottom sheet 模式) 處理；桌面 modal 居中不需要
        if (window.innerWidth > 600) {
            content.style.maxHeight = '';
            return;
        }
        const vv = window.visualViewport;
        // visualViewport.height = 可見區高度 (鍵盤彈起時會變小)
        content.style.maxHeight = `${vv.height}px`;
        // 註：原本還有 transform: translateY(vv.offsetTop) 推 sheet 上去，但 iOS Safari offsetTop 永遠是 0，
        // 反而會在 Android 偶發出現小 offset，audit 建議直接拿掉
    };

    window.visualViewport.addEventListener('resize', onResize);
    window.visualViewport.addEventListener('scroll', onResize);
    // 初始化一次
    requestAnimationFrame(onResize);
}

function sweepOrphanSelectPanels() {
    document.querySelectorAll('body > .custom-select-panel').forEach(p => {
        const id = p.dataset.csPanelId;
        const matching = id ? document.querySelector(`.custom-select[data-cs-panel-id="${id}"]`) : null;
        if (!matching) p.remove();
    });
}

export function closeAllModals() {
    document.querySelectorAll('.modal-overlay').forEach(m => m.remove());
}

// 表單 modal：自動產出欄位與按鈕，回傳值給 onSubmit
export function openFormModal({ title, fields = [], values = {}, submitLabel = '儲存', cancelLabel = '取消', onSubmit, onFormMount, onClose, maxWidth = 600, headerHtml = '' }) {
    const fieldsHtml = fields.map(f => renderField(f, values[f.name] ?? f.value ?? '')).join('');
    const datalistsHtml = fields
        .filter(f => Array.isArray(f.suggestions) && f.suggestions.length)
        .map(f => `<datalist id="dl-${f.name}">${f.suggestions.map(s => `<option value="${escapeAttr(s)}"></option>`).join('')}</datalist>`)
        .join('');

    const bodyHtml = `
        ${headerHtml || ''}
        <form class="form-grid" id="form-modal-form" novalidate>
            ${fieldsHtml}
        </form>
        ${datalistsHtml}
    `;
    const footerHtml = `
        <button type="button" class="btn btn-outline" data-action="cancel">${cancelLabel}</button>
        <button type="submit" form="form-modal-form" class="btn btn-primary">${submitLabel}</button>
    `;

    return openModal({
        title,
        bodyHtml,
        footerHtml,
        maxWidth,
        onClose,
        lockOutsideClose: true,  // 編輯中誤點外面 → 震動提醒，不直接關掉
        onMount: (overlay, close) => {
            const form = overlay.querySelector('#form-modal-form');
            overlay.querySelector('[data-action="cancel"]').addEventListener('click', close);
            initCustomSelects(form);
            form.addEventListener('submit', (e) => {
                e.preventDefault();
                const data = {};
                let firstInvalid = null;
                let firstInvalidLabel = '';
                fields.forEach(f => {
                    // checkbox-group 特殊: 收集所有 name=同名的 checked value
                    if (f.type === 'checkbox-group') {
                        const els = form.querySelectorAll(`input[type="checkbox"][name="${f.name}"]`);
                        data[f.name] = Array.from(els).filter(cb => cb.checked).map(cb => cb.value);
                        return;
                    }
                    const el = form.querySelector(`[name="${f.name}"]`);
                    if (!el) return;
                    let val = f.type === 'checkbox' ? el.checked : el.value.trim();
                    if (f.type === 'number' && val !== '') val = Number(val);
                    const targetForError = el.closest('.custom-select') || el;
                    if (f.required && (val === '' || val == null)) {
                        if (!firstInvalid) {
                            firstInvalid = targetForError;
                            firstInvalidLabel = f.label || f.name;
                        }
                        targetForError.classList.add('input-error');
                    } else {
                        targetForError.classList.remove('input-error');
                    }
                    data[f.name] = val === '' ? null : val;
                });
                if (firstInvalid) {
                    const focusTarget = firstInvalid.classList.contains('custom-select')
                        ? firstInvalid.querySelector('.custom-select-trigger')
                        : firstInvalid;
                    focusTarget?.focus();
                    if (focusTarget?.scrollIntoView) focusTarget.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    showToast(`「${firstInvalidLabel}」必填，請補上`, 'danger', 4000);
                    return;
                }
                // audit: 提交中 disable submit + 加 spinner，防連點
                const submitBtn = document.querySelector(`button[form="${form.id}"][type="submit"]`);
                const origLabel = submitBtn?.innerHTML;
                if (submitBtn) {
                    submitBtn.disabled = true;
                    submitBtn.innerHTML = '<i class="ph ph-spinner-gap" style="animation: spin 0.8s linear infinite;"></i> 處理中…';
                }
                Promise.resolve(onSubmit(data)).then(result => {
                    if (result !== false) close();
                    else if (submitBtn) {
                        // 表單 reject (return false) → 還原 button 讓用戶改後再提
                        submitBtn.disabled = false;
                        submitBtn.innerHTML = origLabel;
                    }
                }).catch(err => {
                    console.error('[form] submit 失敗:', err);
                    if (submitBtn) {
                        submitBtn.disabled = false;
                        submitBtn.innerHTML = origLabel;
                    }
                });
            });
            if (onFormMount) onFormMount(form);
            // 自動把所有 date input 升級成 Flatpickr (繁中、漂亮)
            initFlatpickr(form);
            // 自動 focus 第一個 input — 排除 date (flatpickr 一 focus 就開日曆, 干擾)
            const first = form.querySelector('.custom-select-trigger, input:not([type="hidden"]):not([type="date"]), textarea');
            if (first) first.focus();
        }
    });
}

// 將 openFormModal 升級為一致的多步驟流程。
// 共居合約的新增 / 編輯都使用這個 helper，避免步驟列、驗證與 footer 再次分岔。
export function initFormWizard({
    form,
    fields = [],
    stepMap = {},
    labels = [],
    initialStep = 1,
    onStepChange
}) {
    if (!form || labels.length === 0) return null;

    fields.forEach(field => {
        const step = stepMap[field.name];
        if (!step) return;
        const selector = [
            `#ph-${field.name}`,
            `#section-${field.name}`,
            `#f-${field.name}`,
            `input[name="${field.name}"]`,
            `textarea[name="${field.name}"]`
        ].join(', ');
        const el = form.querySelector(selector);
        if (!el) return;
        // 只有原本就是資料用 hidden field 才跨步驟保留。
        // 「最後應收」會在視覺升級時把 readonly number input 轉為 hidden，
        // 但它仍屬於第 3 步，不能因 DOM type 被誤判為每步都顯示。
        if (field.type === 'hidden') {
            el.dataset.wizardStep = 'all';
            return;
        }
        const target = el.id?.startsWith('ph-') || el.id?.startsWith('section-')
            ? el
            : el.closest('.form-group, .form-section-divider');
        if (target) target.dataset.wizardStep = String(step);
    });

    const stepper = document.createElement('div');
    stepper.className = 'wizard-stepper';
    stepper.setAttribute('aria-label', '表單進度');
    stepper.innerHTML = labels.map((label, index) => `
        <div class="wiz-step" data-wiz-step="${index + 1}">
            <span class="wiz-step-num">${index + 1}</span>
            <span class="wiz-step-label">${label}</span>
        </div>
        ${index < labels.length - 1 ? '<span class="wiz-step-bar" aria-hidden="true"></span>' : ''}
    `).join('');
    form.insertBefore(stepper, form.firstChild);

    const overlay = form.closest('.modal-overlay');
    const footer = overlay?.querySelector('.modal-footer');
    const submitBtn = footer?.querySelector('button[type="submit"]');
    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'btn btn-outline wizard-prev';
    prevBtn.innerHTML = '<i class="ph ph-caret-left"></i> 上一步';
    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'btn btn-primary wizard-next';
    nextBtn.innerHTML = '下一步 <i class="ph ph-caret-right"></i>';
    if (footer && submitBtn) {
        footer.insertBefore(prevBtn, submitBtn);
        footer.insertBefore(nextBtn, submitBtn);
    }

    let currentStep = Math.max(1, Math.min(labels.length, Number(initialStep) || 1));

    const validateCurrentStep = () => {
        const requiredFields = fields.filter(field => stepMap[field.name] === currentStep && field.required);
        let firstInvalid = null;
        let invalidLabel = '';
        requiredFields.forEach(field => {
            const el = form.querySelector(`[name="${field.name}"]`);
            if (!el) return;
            const value = String(el.value || '').trim();
            const target = el.closest('.custom-select') || el;
            if (!value) {
                if (!firstInvalid) {
                    firstInvalid = target;
                    invalidLabel = field.label || field.name;
                }
                target.classList.add('input-error');
            } else {
                target.classList.remove('input-error');
            }
        });
        if (!firstInvalid) return true;
        const focusTarget = firstInvalid.classList.contains('custom-select')
            ? firstInvalid.querySelector('.custom-select-trigger')
            : firstInvalid;
        focusTarget?.focus();
        focusTarget?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
        showToast(`「${invalidLabel}」必填，請補上`, 'danger', 4000);
        return false;
    };

    const setStep = step => {
        currentStep = Math.max(1, Math.min(labels.length, Number(step) || 1));
        form.querySelectorAll('[data-wizard-step]').forEach(el => {
            const fieldStep = el.dataset.wizardStep;
            el.hidden = fieldStep !== 'all' && Number(fieldStep) !== currentStep;
        });
        stepper.querySelectorAll('.wiz-step').forEach(el => {
            const stepNumber = Number(el.dataset.wizStep);
            const isCurrent = stepNumber === currentStep;
            const isDone = stepNumber < currentStep;
            el.classList.toggle('is-current', isCurrent);
            el.classList.toggle('is-done', isDone);
            el.setAttribute('aria-current', isCurrent ? 'step' : 'false');
            const num = el.querySelector('.wiz-step-num');
            num.innerHTML = isDone ? '<i class="ph ph-check"></i>' : String(stepNumber);
        });
        stepper.querySelectorAll('.wiz-step-bar').forEach((bar, index) => {
            bar.classList.toggle('is-done', (index + 1) < currentStep);
        });
        prevBtn.hidden = currentStep === 1;
        nextBtn.hidden = currentStep === labels.length;
        if (submitBtn) submitBtn.hidden = currentStep !== labels.length;
        if (typeof onStepChange === 'function') onStepChange(currentStep);
        const modalBody = overlay?.querySelector('.modal-body');
        if (modalBody) modalBody.scrollTop = 0;
    };

    prevBtn.addEventListener('click', () => setStep(currentStep - 1));
    nextBtn.addEventListener('click', () => {
        if (validateCurrentStep()) setStep(currentStep + 1);
    });
    form.addEventListener('keydown', event => {
        if (event.key !== 'Enter' || currentStep >= labels.length) return;
        const tag = (event.target.tagName || '').toLowerCase();
        if (tag === 'textarea' || event.target.closest?.('.adj-row')) return;
        event.preventDefault();
        nextBtn.click();
    });

    setStep(currentStep);
    return {
        getCurrentStep: () => currentStep,
        setStep,
        refresh: () => setStep(currentStep)
    };
}

// 將「最後應收」從一般 readonly input 提升為帳務結果卡。
// input 仍保留在表單中作為 single source of truth，視覺層另用 output 呈現千分位。
export function initFinalReceivable({
    form,
    inputName = 'totalDue',
    label = '最後應收',
    getFormula
}) {
    const input = form?.querySelector(`[name="${inputName}"]`);
    const group = input?.closest('.form-group');
    if (!input || !group) return null;

    group.classList.add('final-receivable-card');
    const labelEl = group.querySelector(`label[for="${input.id}"]`) || group.querySelector('label');
    if (labelEl) {
        labelEl.className = 'final-receivable-label';
        labelEl.innerHTML = `<span>${label}</span><span class="final-receivable-badge"><i class="ph ph-calculator"></i> 自動計算</span>`;
    }

    input.readOnly = true;
    input.type = 'hidden';
    input.setAttribute('aria-hidden', 'true');

    const result = document.createElement('div');
    result.className = 'final-receivable-result';
    result.innerHTML = `
        <div class="final-receivable-value">
            <span class="final-receivable-currency">NT$</span>
            <output class="final-receivable-amount" aria-live="polite" aria-atomic="true">0</output>
        </div>
        <div class="final-receivable-formula"><i class="ph ph-equals"></i><span></span></div>
    `;
    input.insertAdjacentElement('afterend', result);

    const amountEl = result.querySelector('.final-receivable-amount');
    const formulaEl = result.querySelector('.final-receivable-formula span');
    const sync = () => {
        const amount = Number(input.value) || 0;
        amountEl.textContent = amount.toLocaleString('zh-TW');
        const formula = typeof getFormula === 'function' ? getFormula() : '';
        formulaEl.textContent = formula || '已包含所有加收與折扣，儲存後以此金額入帳';
        group.classList.toggle('is-zero', amount === 0);
    };
    sync();
    return { input, group, sync };
}

// === Flatpickr 日期選擇器 ===
export function initFlatpickr(scope) {
    if (typeof window.flatpickr !== 'function') return;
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
        firstDayOfWeek: 1 // 從週一開始
    };
    scope.querySelectorAll('input[type="date"]').forEach(input => {
        if (input.dataset.fpAttached === '1') return;
        input.dataset.fpAttached = '1';
        window.flatpickr(input, {
            locale: tightLocale,
            dateFormat: 'Y-m-d',
            allowInput: true,
            disableMobile: true,
            position: 'auto',
            monthSelectorType: 'static' // 用 < 月 > 樣式，不用 dropdown
        });
    });
    // 月份選擇器: 用 type="month" 或 [data-fp-month] 觸發 Flatpickr month-only mode
    scope.querySelectorAll('input[type="month"], input[data-fp-month]').forEach(input => {
        if (input.dataset.fpAttached === '1') return;
        input.dataset.fpAttached = '1';
        // type=month 的 value 是 YYYY-MM；Flatpickr 需要 type=text 才能完全接管
        if (input.type === 'month') input.type = 'text';
        window.flatpickr(input, {
            locale: tightLocale,
            dateFormat: 'Y-m',
            allowInput: true,
            disableMobile: true,
            position: 'auto',
            monthSelectorType: 'static',
            // 只顯月份 — 抓 onChange 自動帶 YYYY-MM
            onChange: (selectedDates, dateStr, instance) => {
                if (selectedDates[0]) {
                    const d = selectedDates[0];
                    const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
                    if (input.value !== ym) input.value = ym;
                }
            }
        });
    });
}

// === 客製化下拉選單 ===
export function initCustomSelects(scope) {
    scope.querySelectorAll('.custom-select').forEach(sel => {
        const trigger = sel.querySelector('.custom-select-trigger');
        const valueEl = sel.querySelector('.custom-select-value');
        const hidden = sel.querySelector('input[type="hidden"]');
        const panel = sel.querySelector('.custom-select-panel');
        const optionsWrap = panel.querySelector('.custom-select-options-wrap') || panel;
        const searchInput = panel.querySelector('.custom-select-search-input');
        const emptyEl = panel.querySelector('.custom-select-empty');
        const placeholderText = valueEl.classList.contains('placeholder') ? valueEl.textContent : (optionsWrap.querySelector('[data-value=""] span')?.textContent || '請選擇...');

        let isOpen = false;

        function position() {
            const rect = trigger.getBoundingClientRect();
            panel.style.minWidth = `${rect.width}px`;
            // audit: clamp 水平位置，避免手機 panel 掉出畫面
            const pw = panel.offsetWidth || rect.width;
            const maxLeft = window.innerWidth - pw - 8;
            panel.style.left = `${Math.max(8, Math.min(rect.left, maxLeft))}px`;
            panel.style.top = `${rect.bottom + 4}px`;
            // 翻到上方若空間不足
            const ph = panel.offsetHeight;
            // visualViewport 處理 iOS 鍵盤彈出後高度變化
            const viewportH = (window.visualViewport?.height) || window.innerHeight;
            if (rect.bottom + ph + 8 > viewportH) {
                panel.style.top = `${rect.top - ph - 4}px`;
            }
        }

        function open() {
            if (isOpen) return;
            isOpen = true;
            sel.classList.add('is-open');
            // 標一個 ID 讓 modal 關閉時能識別孤兒
            const panelId = `cs-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
            sel.dataset.csPanelId = panelId;
            panel.dataset.csPanelId = panelId;
            // portal 到 body 避免 modal overflow 裁切
            document.body.appendChild(panel);
            panel.hidden = false;
            position();
            document.addEventListener('click', onOutsideClick, true);
            document.addEventListener('keydown', onKeyDown);
            window.addEventListener('resize', position);
            window.addEventListener('scroll', position, true);
            // 開啟時若可搜尋 → 自動 focus + 清空之前的 query
            if (searchInput) {
                searchInput.value = '';
                applyFilter('');
                requestAnimationFrame(() => searchInput.focus());
            }
        }

        function close() {
            if (!isOpen) return;
            isOpen = false;
            sel.classList.remove('is-open');
            panel.hidden = true;
            sel.appendChild(panel); // 收回原本位置
            document.removeEventListener('click', onOutsideClick, true);
            document.removeEventListener('keydown', onKeyDown);
            window.removeEventListener('resize', position);
            window.removeEventListener('scroll', position, true);
        }

        function selectValue(value, label) {
            hidden.value = value;
            valueEl.textContent = value ? label : placeholderText;
            valueEl.classList.toggle('placeholder', !value);
            sel.classList.remove('input-error');
            panel.querySelectorAll('.custom-select-option').forEach(o => {
                o.classList.toggle('is-selected', o.dataset.value === value);
            });
            hidden.dispatchEvent(new Event('change', { bubbles: true }));
            close();
            trigger.focus();
        }

        function onOutsideClick(e) {
            if (!sel.contains(e.target) && !panel.contains(e.target)) close();
        }
        function onKeyDown(e) {
            if (e.key === 'Escape') {
                close();
                trigger.focus();
            }
        }

        trigger.addEventListener('click', (e) => {
            e.stopPropagation();
            isOpen ? close() : open();
        });

        function bindOptionClicks() {
            optionsWrap.querySelectorAll('.custom-select-option').forEach(opt => {
                if (opt.__bound) return;
                opt.__bound = true;
                opt.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const v = opt.dataset.value;
                    const lbl = opt.querySelector('span').textContent;
                    selectValue(v, lbl);
                });
            });
        }
        bindOptionClicks();

        // 搜尋過濾
        function applyFilter(q) {
            const query = (q || '').trim().toLowerCase();
            let visibleCount = 0;
            optionsWrap.querySelectorAll('.custom-select-option').forEach(opt => {
                if (opt.dataset.value === '') {
                    // placeholder 選項在搜尋時隱藏
                    opt.style.display = query ? 'none' : '';
                    return;
                }
                const text = opt.textContent.toLowerCase();
                const match = !query || text.includes(query);
                opt.style.display = match ? '' : 'none';
                if (match) visibleCount++;
            });
            if (emptyEl) emptyEl.hidden = visibleCount > 0;
        }

        if (searchInput) {
            searchInput.addEventListener('input', e => applyFilter(e.target.value));
            searchInput.addEventListener('keydown', e => {
                // 防止 Enter 觸發表單送出
                if (e.key === 'Enter') {
                    e.preventDefault();
                    // 若只剩一個結果，自動選它
                    const visible = Array.from(optionsWrap.querySelectorAll('.custom-select-option'))
                        .filter(o => o.style.display !== 'none' && o.dataset.value);
                    if (visible.length === 1) visible[0].click();
                }
                if (e.key === 'Escape') {
                    close();
                    trigger.focus();
                }
            });
            // 點搜尋框時不要關閉 panel
            searchInput.addEventListener('click', e => e.stopPropagation());
        }

        // 對外暴露：動態替換選項清單（用於級聯 select）
        sel.__setOptions = function(newOptions, newPlaceholder) {
            if (isOpen) close();
            const ph = newPlaceholder || placeholderText;
            optionsWrap.innerHTML = `
                <button type="button" class="custom-select-option is-selected" data-value="">
                    <span>${ph}</span>
                </button>
                ${newOptions.map(o => `
                    <button type="button" class="custom-select-option" data-value="${String(o.value).replace(/"/g, '&quot;')}">
                        <span>${o.label}</span>
                        <i class="ph ph-check"></i>
                    </button>
                `).join('')}
            `;
            hidden.value = '';
            valueEl.textContent = ph;
            valueEl.classList.add('placeholder');
            hidden.dispatchEvent(new Event('change', { bubbles: true }));
            if (searchInput) searchInput.value = '';
            if (emptyEl) emptyEl.hidden = true;
            bindOptionClicks();
        };

        // 對外暴露：程式化設定當前選中 (含更新 trigger 文字)
        sel.__setValue = function(value) {
            const opt = optionsWrap.querySelector(`.custom-select-option[data-value="${String(value).replace(/"/g, '&quot;')}"]`);
            if (!opt) return false;
            const label = opt.querySelector('span').textContent;
            selectValue(value, label);
            return true;
        };
    });
}

function escapeAttr(s) {
    return String(s).replace(/"/g, '&quot;');
}

function renderField(field, currentValue) {
    const { name, label, type = 'text', required = false, placeholder = '', options = [], rows = 3, hint = '', span = 1 } = field;
    // 必填: 視覺紅星 + sr-only「必填」給螢幕報讀
    const req = required ? '<span style="color: var(--color-danger);" aria-hidden="true">*</span><span class="sr-only">必填</span>' : '';
    const labelHtml = label ? `<label for="f-${name}">${label} ${req}</label>` : '';
    const hintHtml = hint ? `<small class="form-hint">${hint}</small>` : '';
    const wrapStyle = `style="grid-column: span ${span};"`;

    if (type === 'section') {
        return `<div id="section-${name}" class="form-section-divider" style="grid-column: 1 / -1; margin-top: 0.5rem; padding-top: 0.75rem; border-top: 1px dashed var(--border-color);">
            <div style="font-weight: 600; color: var(--text-main); font-size: 0.95rem;">${label}</div>
            ${hint ? `<small class="form-hint" style="display:block; margin-top:0.25rem;">${hint}</small>` : ''}
        </div>`;
    }

    // 'placeholder' 類型：渲染一個空的 div，給 onFormMount 動態注入內容 (例如可多筆的子表單)
    if (type === 'placeholder') {
        return `<div id="ph-${name}" style="grid-column: 1 / -1;"></div>`;
    }

    // 'hidden' 類型：純資料 input，不顯示 (給 placeholder 子表單算完後寫回用)
    if (type === 'hidden') {
        return `<input type="hidden" name="${name}" id="f-${name}" value="${escapeAttr(currentValue ?? field.value ?? '')}">`;
    }

    if (type === 'select') {
        const placeholderText = field.placeholder || '請選擇...';
        const searchable = !!field.searchable;
        const opts = options.map(opt => {
            const v = typeof opt === 'object' ? opt.value : opt;
            const lbl = typeof opt === 'object' ? opt.label : opt;
            return { value: String(v), label: String(lbl) };
        });
        const selected = opts.find(o => o.value === String(currentValue ?? ''));
        const displayLabel = selected ? selected.label : placeholderText;
        const placeholderCls = selected ? '' : 'placeholder';

        const optionsHtml = `
            <button type="button" class="custom-select-option ${selected ? '' : 'is-selected'}" data-value="">
                <span>${placeholderText}</span>
            </button>
            ${opts.map(o => `
                <button type="button" class="custom-select-option ${selected && selected.value === o.value ? 'is-selected' : ''}" data-value="${escapeAttr(o.value)}">
                    <span>${o.label}</span>
                    <i class="ph ph-check"></i>
                </button>
            `).join('')}
        `;

        const searchHtml = searchable
            ? `<div class="custom-select-search">
                    <i class="ph ph-magnifying-glass"></i>
                    <input type="text" class="custom-select-search-input" placeholder="輸入關鍵字搜尋..." autocomplete="off">
               </div>`
            : '';

        return `<div class="form-group" ${wrapStyle}>
            ${labelHtml}
            <div class="custom-select ${searchable ? 'is-searchable' : ''}" data-name="${name}">
                <button type="button" class="custom-select-trigger" id="f-${name}">
                    <span class="custom-select-value ${placeholderCls}">${displayLabel}</span>
                    <i class="ph ph-caret-down custom-select-icon"></i>
                </button>
                <input type="hidden" name="${name}" value="${selected ? escapeAttr(selected.value) : ''}">
                <div class="custom-select-panel" hidden>
                    ${searchHtml}
                    <div class="custom-select-options-wrap">${optionsHtml}</div>
                    <div class="custom-select-empty" hidden>查無符合項目</div>
                </div>
            </div>
            ${hintHtml}
        </div>`;
    }

    if (type === 'textarea') {
        return `<div class="form-group" ${wrapStyle}>
            ${labelHtml}
            <textarea id="f-${name}" name="${name}" class="form-input" rows="${rows}" placeholder="${placeholder}" ${required ? 'required' : ''}>${currentValue ?? ''}</textarea>
            ${hintHtml}
        </div>`;
    }

    if (type === 'checkbox') {
        const checked = currentValue ? 'checked' : '';
        return `<div class="form-group form-checkbox" ${wrapStyle}>
            <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                <input type="checkbox" name="${name}" ${checked}>
                <span>${label}</span>
            </label>
            ${hintHtml}
        </div>`;
    }

    if (type === 'checkbox-group') {
        // 多選 checkbox group. currentValue = array of selected values
        const selected = new Set(Array.isArray(currentValue) ? currentValue.map(String) : []);
        const opts = Array.isArray(field.options) ? field.options : [];
        return `<div class="form-group" ${wrapStyle}>
            ${labelHtml}
            <div class="checkbox-group" style="display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; padding: 0.5rem 0;">
                ${opts.map(o => {
                    const val = String(o.value);
                    const isChecked = selected.has(val) ? 'checked' : '';
                    return `
                        <label style="display: flex; align-items: center; gap: 0.35rem; cursor: pointer; user-select: none;">
                            <input type="checkbox" name="${name}" value="${escapeAttr(val)}" ${isChecked}>
                            <span>${o.label}</span>
                        </label>
                    `;
                }).join('')}
            </div>
            ${hintHtml}
        </div>`;
    }

    const listAttr = Array.isArray(field.suggestions) && field.suggestions.length ? `list="dl-${name}"` : '';
    return `<div class="form-group" ${wrapStyle}>
        ${labelHtml}
        <input id="f-${name}" type="${type}" name="${name}" class="form-input"
            value="${currentValue ?? ''}" placeholder="${placeholder}" ${listAttr} ${required ? 'required' : ''}>
        ${hintHtml}
    </div>`;
}

// 確認對話框
export function openConfirm({ title = '確認操作', message, confirmLabel = '確認', cancelLabel = '取消', danger = false, onConfirm, maxWidth = 420, hideCancel = false, onMount }) {
    const bodyHtml = `<div style="margin: 0; color: var(--text-main); line-height: 1.6;">${message}</div>`;
    const footerHtml = `
        ${hideCancel ? '' : `<button type="button" class="btn btn-outline" data-action="cancel">${cancelLabel}</button>`}
        <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-action="confirm">${confirmLabel}</button>
    `;
    return openModal({
        title,
        bodyHtml,
        footerHtml,
        maxWidth,
        lockOutsideClose: true,  // 確認彈窗也鎖外點，避免不小心關掉
        onMount: (overlay, close) => {
            overlay.querySelector('[data-action="cancel"]')?.addEventListener('click', close);
            overlay.querySelector('[data-action="confirm"]').addEventListener('click', () => {
                Promise.resolve(onConfirm?.()).then(result => {
                    if (result !== false) close();
                });
            });
            // caller 可傳 onMount 掛額外的 checkbox / search 事件
            if (typeof onMount === 'function') onMount(overlay, close);
        }
    });
}

// 詳情檢視（唯讀）
export function openDetailModal({ title, items = [], topHtml = '', extraHtml = '', maxWidth = 560, footerHtml = '', onMount }) {
    const grid = items.map(it => `
        <div class="detail-item">
            <label>${it.label}</label>
            <span>${it.value ?? '<span style="color: var(--text-muted)">—</span>'}</span>
        </div>
    `).join('');
    const bodyHtml = `${topHtml || ''}<div class="property-detail-grid">${grid}</div>${extraHtml || ''}`;
    return openModal({ title, bodyHtml, maxWidth, footerHtml, onMount });
}

// Toast 提示
let toastContainer = null;
function ensureToastContainer() {
    if (toastContainer) return toastContainer;
    toastContainer = document.createElement('div');
    toastContainer.id = 'toast-container';
    // QW-M3: 加 ARIA — 螢幕閱讀器會自動朗讀 polite 區的新訊息
    toastContainer.setAttribute('role', 'region');
    toastContainer.setAttribute('aria-live', 'polite');
    toastContainer.setAttribute('aria-label', '系統通知');
    document.body.appendChild(toastContainer);
    return toastContainer;
}

// ⚠ XSS 防禦: message 一律走 textContent (不再 innerHTML)
// 之前的 toast.innerHTML = `... <span>${message}</span>` 會被 tenant 名稱裡的
// <img onerror=...> payload 利用，audit 列為 high priority XSS sink
export function showToast(message, type = 'success', duration = 2500) {
    ensureToastContainer();
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    if (type === 'danger') toast.setAttribute('role', 'alert');
    const iconName = type === 'success' ? 'ph-check-circle' : type === 'danger' ? 'ph-x-circle' : type === 'warning' ? 'ph-warning' : 'ph-info';
    const iconEl = document.createElement('i');
    iconEl.className = `ph-fill ${iconName}`;
    iconEl.setAttribute('aria-hidden', 'true');
    const span = document.createElement('span');
    span.textContent = String(message ?? '');  // ← 安全寫入，不解析 HTML
    toast.append(iconEl, ' ', span);
    toastContainer.appendChild(toast);
    requestAnimationFrame(() => toast.classList.add('show'));
    setTimeout(() => {
        toast.classList.remove('show');
        setTimeout(() => toast.remove(), 260);
    }, duration);
    return toast;  // 回傳 element 讓 caller 可加 click / cursor 等額外行為
}

// === Loading toast — 給 async 操作 (寄合約 / push line / PDF 匯出 / 批次結帳) 用 ===
// 用法: const tid = showLoadingToast('寄合約中...'); try { await ... } finally { hideLoadingToast(tid); }
const _loadingToasts = new Map();
export function showLoadingToast(message, key) {
    ensureToastContainer();
    const tid = key || `lt-${Date.now()}-${Math.random().toString(36).slice(2,6)}`;
    // 若同 key 已存在 → 更新訊息不重複建
    const existing = _loadingToasts.get(tid);
    if (existing) {
        const span = existing.querySelector('span');
        if (span) span.textContent = String(message ?? '');
        return tid;
    }
    const toast = document.createElement('div');
    toast.className = 'toast toast-loading show';
    toast.setAttribute('role', 'status');
    const spinner = document.createElement('i');
    spinner.className = 'ph ph-circle-notch';
    spinner.setAttribute('aria-hidden', 'true');
    spinner.style.animation = 'spin 0.8s linear infinite';
    const span = document.createElement('span');
    span.textContent = String(message ?? '處理中…');
    toast.append(spinner, ' ', span);
    toastContainer.appendChild(toast);
    _loadingToasts.set(tid, toast);
    return tid;
}
export function hideLoadingToast(tid) {
    const toast = _loadingToasts.get(tid);
    if (!toast) return;
    _loadingToasts.delete(tid);
    toast.classList.remove('show');
    setTimeout(() => toast.remove(), 260);
}

// UIUX #3: 危險操作護欄 — 5 秒倒數 undo toast
// 用法: showUndoToast({ message: '已刪除合約 C012', onUndo: () => restore(), onCommit: () => actualCloudDelete(), durationMs: 5000 })
// - 倒數期間點 toast 上「復原」→ 觸發 onUndo
// - 5 秒過後 toast 消失 → 觸發 onCommit (例如真的推 cloud DELETE)
export function showUndoToast({ message, onUndo, onCommit, durationMs = 5000 }) {
    ensureToastContainer();
    const toast = document.createElement('div');
    toast.className = 'toast toast-undo';
    toast.setAttribute('role', 'status');
    // ⚠ XSS 防禦: 改 DOM 構建 + textContent (同 showToast)
    const ic = document.createElement('i');
    ic.className = 'ph-fill ph-arrow-counter-clockwise';
    ic.setAttribute('aria-hidden', 'true');
    const msgSpan = document.createElement('span');
    msgSpan.className = 'undo-msg';
    msgSpan.textContent = String(message ?? '');
    const undoBtn = document.createElement('button');
    undoBtn.className = 'undo-btn';
    undoBtn.type = 'button';
    undoBtn.textContent = '復原';
    const countSpan = document.createElement('span');
    countSpan.className = 'undo-countdown';
    countSpan.setAttribute('aria-hidden', 'true');
    countSpan.textContent = String(Math.ceil(durationMs / 1000));
    const progressWrap = document.createElement('span');
    progressWrap.className = 'undo-progress';
    progressWrap.setAttribute('aria-hidden', 'true');
    const progressFill = document.createElement('span');
    progressFill.className = 'undo-progress-fill';
    progressWrap.appendChild(progressFill);
    toast.append(ic, msgSpan, undoBtn, countSpan, progressWrap);
    toastContainer.appendChild(toast);
    requestAnimationFrame(() => {
        toast.classList.add('show');
        // QW: 啟動底部進度條 (從 100% → 0%)
        const fill = toast.querySelector('.undo-progress-fill');
        if (fill) {
            fill.style.transition = `width ${durationMs}ms linear`;
            requestAnimationFrame(() => { fill.style.width = '0%'; });
        }
    });

    let secondsLeft = Math.ceil(durationMs / 1000);
    const countdownEl = toast.querySelector('.undo-countdown');
    const tick = setInterval(() => {
        secondsLeft--;
        if (countdownEl) countdownEl.textContent = String(Math.max(0, secondsLeft));
    }, 1000);

    let isUndone = false;
    const dismiss = () => {
        clearInterval(tick);
        clearTimeout(timer);
        toast.classList.remove('show');
        setTimeout(() => toast.remove(), 260);
    };

    toast.querySelector('.undo-btn').addEventListener('click', () => {
        if (isUndone) return;
        isUndone = true;
        try { onUndo && onUndo(); } catch (e) { console.error('[undo] onUndo failed:', e); }
        dismiss();
    });

    const timer = setTimeout(() => {
        if (isUndone) return;
        try { onCommit && onCommit(); } catch (e) { console.error('[undo] onCommit failed:', e); }
        dismiss();
    }, durationMs);
}

export function refreshView() {
    if (typeof window.refreshCurrentView === 'function') {
        window.refreshCurrentView();
    }
}
