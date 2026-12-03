import { mockData, store } from '../data.js';
import { openFormModal, openConfirm, openDetailModal, openModal, showToast, refreshView } from '../utils/ui.js';
import { escapeHtml as esc, escapeAttr } from '../utils/escape.js';
import { filterContractsByMode, filterTenantsByMode } from '../utils/modeFilter.js';
import { canHelperView, isHelper, isOperationsReadOnly } from '../utils/helperAccess.js';
import { moneyAmount } from '../utils/moneyDisplay.js';
import { rowAction, rowActionGroup } from '../utils/rowActions.js';
import { entityCard } from '../utils/entityCard.js';
import { emptyState } from '../utils/emptyState.js';
import { contractPaymentStatus } from '../utils/contractPaymentStatus.js';
import { resolveTenantBuildingName, tenantNewestFirst } from '../utils/tenantList.js';

const TENANT_STATUSES = ['居住中', '待入住', '已退租'];
const TENANT_TRACKING = [
    { key: 'rentSubsidyIntent', title: '租補申請', label: '有意申請租補', checked: 'yes', unchecked: 'no', negativeLabel: '不申請' },
    { key: 'subleaseRegistrationStatus', title: '轉租資料登記', label: '已完成轉租資料登記', checked: 'registered', unchecked: 'not_registered', negativeLabel: '尚未登記' }
];

export function renderTenants() {
    const tenants = [...filterTenantsByMode(mockData.tenants)].sort(tenantNewestFirst);

    const totalTenants = tenants.length;
    const activeTenants = tenants.filter(t => t.status === '居住中').length;
    const pendingTenants = tenants.filter(t => t.status === '待入住').length;
    const inactiveTenants = tenants.filter(t => t.status === '已退租').length;

    // LINE 綁定統計 — 5/27 上線後追蹤用
    const activeBoundCount = tenants.filter(t => t.status === '居住中' && t.lineUserId).length;
    const activeUnboundCount = activeTenants - activeBoundCount;
    const bindRate = activeTenants > 0 ? Math.round(activeBoundCount / activeTenants * 100) : 0;
    const buildingOrder = new Map((mockData.buildings || []).map((building, index) => [building.name, index]));
    const buildingCounts = tenants.reduce((counts, tenant) => {
        const name = resolveTenantBuildingName(tenant, { properties: mockData.properties, buildings: mockData.buildings });
        counts.set(name, (counts.get(name) || 0) + 1);
        return counts;
    }, new Map());
    const tenantBuildings = [...buildingCounts.keys()].sort((a, b) => {
        if (a === '未分類') return 1;
        if (b === '未分類') return -1;
        return (buildingOrder.get(a) ?? 999) - (buildingOrder.get(b) ?? 999) || a.localeCompare(b, 'zh-Hant');
    });

    const tableRows = tenants.map(t => {
        const hasStatus = !!t.status;
        let statusClass = 'primary';
        let statusLabel = hasStatus ? t.status : '未標示';
        if (t.status === '居住中') statusClass = 'success';
        else if (t.status === '待入住') statusClass = 'warning';
        else if (t.status === '已退租') statusClass = 'info';
        else if (!hasStatus) statusClass = 'muted';

        // LINE 綁定狀態 cell
        const lineBound = !!t.lineUserId;
        const lineCell = lineBound
            ? `<div style="display: flex; flex-direction: column; gap: 2px;">
                   <span class="status-badge success" style="font-size: var(--text-2xs); align-self: flex-start;"><i class="ph-fill ph-check-circle"></i> 已綁定</span>
                   ${t.lineDisplayName ? `<span style="font-size: var(--text-2xs); color: var(--text-muted);">${esc(t.lineDisplayName)}</span>` : ''}
               </div>`
            : (t.status === '居住中'
                ? `<span class="status-badge warning" style="font-size: var(--text-2xs);"><i class="ph ph-warning"></i> 未綁定</span>`
                : `<span style="color: var(--text-muted); font-size: var(--text-xs);">—</span>`);

        const buildingName = resolveTenantBuildingName(t, { properties: mockData.properties, buildings: mockData.buildings });
        const searchText = [t.name, t.phone, t.email, t.currentProperty || '', buildingName, t.lineDisplayName || ''].join(' ').toLowerCase();

        // 共用 action HTML — 桌機 / mobile 都用
        const phoneAction = t.phone
            ? `<a class="btn btn-outline btn-xs btn-icon-only" href="tel:${t.phone.replace(/\D/g,'')}" title="撥打電話" aria-label="撥打電話"><i class="ph ph-phone"></i></a>`
            : `<button type="button" class="btn btn-outline btn-xs btn-icon-only" disabled title="無電話" aria-label="無電話"><i class="ph ph-phone"></i></button>`;
        const actionsHtml = rowActionGroup(`
            ${rowAction({ action: "view", id: t.id, icon: "ph-eye", title: "詳細資料", className: "tenant-action" })}
            ${rowAction({ action: "edit", id: t.id, icon: "ph-pencil", title: "編輯資料", className: "tenant-action" })}
            ${phoneAction}
            ${rowAction({ action: "delete", id: t.id, icon: "ph-trash", title: "刪除", variant: "danger", className: "tenant-action" })}
        `);

        // shared tr data-attrs — 桌機 + mobile card 都帶, filter 才不會分裂
        const rowAttrs = `data-row-id="${esc(t.id)}" data-status="${esc(t.status)}" data-building="${escapeAttr(buildingName)}" data-line="${lineBound ? 'bound' : 'unbound'}" data-search="${escapeAttr(searchText)}"`;

        // LINE 綁定 chip (mobile card title 旁)
        const lineChip = lineBound
            ? `<span class="status-badge success" style="font-size: var(--text-2xs); margin-left: 0.4rem; vertical-align: 1px;"><i class="ph-fill ph-check-circle"></i> LINE</span>`
            : (t.status === '居住中'
                ? `<span class="status-badge warning" style="font-size: var(--text-2xs); margin-left: 0.4rem; vertical-align: 1px;"><i class="ph ph-warning"></i> 未綁</span>`
                : '');

        return `
            <tr ${rowAttrs} class="row-desktop">
                <td>
                    <div style="display: flex; align-items: center; gap: 0.75rem;">
                        <div style="width: 40px; height: 40px; border-radius: var(--radius-full); background-color: var(--color-primary); color: var(--text-inverse); display: flex; align-items: center; justify-content: center; font-weight: 600; font-size: var(--text-base);">
                            ${esc((t.name || '?').charAt(0))}
                        </div>
                        <div>
                            <strong style="font-size: var(--text-base);">${esc(t.name || '(未命名)')}</strong>
                            <div style="font-size: var(--text-xs); color: var(--text-muted);">${esc(t.email || '')}</div>
                        </div>
                    </div>
                </td>
                <td><div style="font-weight: 500;">${t.phone ? esc(t.phone) : '<span style="color: var(--text-muted)">—</span>'}</div></td>
                <td>
                    <div style="max-width: 200px;">
                        <div style="font-weight: 500; margin-bottom: 0.25rem;">${t.currentProperty ? esc(t.currentProperty) : '<span style="color: var(--text-muted)">未指定物件</span>'}</div>
                        <span class="status-badge ${statusClass}" style="font-size: var(--text-xs);">${esc(statusLabel)}</span>
                    </div>
                </td>
                <td>${lineCell}</td>
                <td><div style="font-size: var(--text-base); color: var(--text-main);">${t.emergencyContact ? esc(t.emergencyContact) : '<span style="color: var(--text-muted)">--</span>'}</div></td>
                <td>${actionsHtml}</td>
            </tr>
            <tr ${rowAttrs} class="row-mobile-card">
                <td colspan="6">
                    ${entityCard({
                        title: `${esc(t.name || '(未命名)')}${lineChip}`,
                        subtitle: t.phone ? esc(t.phone) : '無電話',
                        hero: {
                            value: '',
                            badge: `<span class="status-badge ${statusClass}" style="font-size: var(--text-2xs);">${esc(statusLabel)}</span>`
                        },
                        chips: [
                            { icon: 'ph-house-line', label: t.currentProperty ? esc(t.currentProperty) : '未指定物件' },
                            t.source ? { icon: 'ph-tag', label: esc(t.source) } : null
                        ].filter(Boolean),
                        meta: [
                            { cap: 'Email', val: t.email ? esc(t.email) : '—' },
                            { cap: '緊急聯絡', val: t.emergencyContact ? esc(t.emergencyContact) : '—' }
                        ],
                        actions: actionsHtml
                    })}
                </td>
            </tr>
        `;
    }).join('');

    return `
        <div class="metrics-grid">
            <div class="card metric-card"><div class="metric-header"><span>總租客數</span><div class="metric-icon primary"><i class="ph ph-users"></i></div></div><div class="metric-value">${totalTenants}</div><div class="metric-subtext">所有租客記錄</div></div>
            <div class="card metric-card"><div class="metric-header"><span>現居租客</span><div class="metric-icon success"><i class="ph ph-house-line"></i></div></div><div class="metric-value">${activeTenants}</div><div class="metric-subtext">目前居住中</div></div>
            <div class="card metric-card ${activeUnboundCount > 0 ? 'highlight-warning' : ''}">
                <div class="metric-header"><span>LINE 綁定</span><div class="metric-icon ${activeUnboundCount > 0 ? 'warning' : 'success'}"><i class="ph ph-link"></i></div></div>
                <div class="metric-value" style="color: ${activeUnboundCount > 0 ? 'var(--color-warning)' : 'var(--color-success)'};">${bindRate}%</div>
                <div class="metric-subtext">${activeBoundCount} / ${activeTenants} 現住客已綁${activeUnboundCount > 0 ? ` · 待催 ${activeUnboundCount} 位` : ''}</div>
            </div>
            <div class="card metric-card"><div class="metric-header"><span>已退租</span><div class="metric-icon info"><i class="ph ph-sign-out"></i></div></div><div class="metric-value">${inactiveTenants}</div><div class="metric-subtext">歷史租客</div></div>
        </div>

        <div class="card">
            <div class="flex justify-between items-center mb-4">
                <div>
                    <h2 class="card-title" style="margin-bottom: 0;"><i class="ph ph-users"></i> 租客清單</h2>
                    <span class="tenant-sort-note"><i class="ph ph-sort-descending"></i> 最新新增優先</span>
                </div>
                <div class="flex gap-2">
                    <div class="search-bar" style="width: 250px;">
                        <i class="ph ph-magnifying-glass"></i>
                        <input type="text" placeholder="搜尋租客姓名或電話..." style="font-size: var(--text-base);">
                    </div>
                    <button class="btn btn-primary" id="btn-new-tenant" data-fab="ph-user-plus">
                        <i class="ph ph-user-plus"></i> 新增租客
                    </button>
                </div>
            </div>

            <div class="filter-bar mb-4">
                <div class="filter-tabs">
                    <button class="filter-tab active" data-filter-value="all">全部 (${totalTenants})</button>
                    <button class="filter-tab" data-filter-value="居住中">居住中 (${activeTenants})</button>
                    <button class="filter-tab" data-filter-value="待入住">待入住 (${pendingTenants})</button>
                    <button class="filter-tab" data-filter-value="已退租">已退租 (${inactiveTenants})</button>
                </div>
                <div class="tenant-building-filters" aria-label="依館別分類">
                    <span class="tenant-building-filters__label"><i class="ph ph-buildings"></i> 館別</span>
                    <button class="filter-chip active" data-filter-value="all" data-filter-group="building">全部館別 (${totalTenants})</button>
                    ${tenantBuildings.map(name => `<button class="filter-chip" data-filter-value="${escapeAttr(name)}" data-filter-group="building">${esc(name)} (${buildingCounts.get(name) || 0})</button>`).join('')}
                </div>
                <div class="filter-chip-group" style="display:flex; gap:0.5rem; flex-wrap:wrap;">
                    ${activeUnboundCount > 0 ? `
                        <button class="filter-chip" data-filter-value="unbound" data-filter-group="line" title="只顯示尚未綁定 LINE 的居住中租客 (點擊切換)">
                            <i class="ph ph-warning"></i> 只看未綁 LINE
                            <span class="filter-chip-count">${activeUnboundCount}</span>
                        </button>
                    ` : ''}
                    ${activeBoundCount > 0 ? `
                        <button class="filter-chip" data-filter-value="bound" data-filter-group="line" title="只顯示已綁定 LINE 的居住中租客 (點擊切換)">
                            <i class="ph ph-check-circle"></i> 只看已綁 LINE
                            <span class="filter-chip-count">${activeBoundCount}</span>
                        </button>
                    ` : ''}
                </div>
            </div>

            <div class="table-container">
                <table class="data-table cards-with-hero" style="table-layout: fixed;">
                    <colgroup>
                        <col style="width: 24%;">
                        <col style="width: 13%;">
                        <col style="width: 20%;">
                        <col style="width: 12%;">
                        <col style="width: 16%;">
                        <col style="width: 15%;">
                    </colgroup>
                    <thead><tr><th>租客資訊</th><th>聯絡方式</th><th>居住狀態</th><th>LINE 綁定</th><th>緊急聯絡人</th><th>操作</th></tr></thead>
                    <tbody>${tableRows}</tbody>
                </table>
            </div>

            <div class="pagination-container" style="display: flex; justify-content: center; margin-top: 2rem;">
                <div class="pagination">
                    <button class="btn btn-outline" disabled><i class="ph ph-caret-left"></i></button>
                    <span class="pagination-info">第 1 頁，共 1 頁</span>
                    <button class="btn btn-outline" disabled><i class="ph ph-caret-right"></i></button>
                </div>
            </div>
        </div>
    `;
}

export function showTenantForm(tenant = null, { onCreated, onUpdated } = {}) {
    if (isOperationsReadOnly()) return;
    const isEdit = !!tenant;
    let updated = null;
    const propertyOptions = [
        { value: '', label: '— 無 —' },
        ...mockData.properties.map(p => ({ value: p.name, label: esc(p.name.replace('聚空間 - ', '')) }))
    ];
    if (tenant?.currentProperty && !propertyOptions.some(option => option.value === tenant.currentProperty)) {
        propertyOptions.push({ value: tenant.currentProperty, label: esc(tenant.currentProperty) });
    }
    const sourceOptions = (mockData.tenantSources || []).map(s => ({ value: s.name, label: esc(s.name) }));
    if (tenant?.source && !sourceOptions.some(option => option.value === tenant.source)) {
        sourceOptions.push({ value: tenant.source, label: esc(tenant.source) });
    }
    const statuses = TENANT_STATUSES.map(value => ({ value, label: value }));
    if (tenant?.status && !TENANT_STATUSES.includes(tenant.status)) {
        statuses.push({ value: tenant.status, label: esc(tenant.status) });
    }
    const trackingValues = isEdit ? Object.fromEntries(TENANT_TRACKING.map(field =>
        [field.key, tenant[field.key] === field.checked]
    )) : {};
    openFormModal({
        title: isEdit ? `編輯租客：${esc(tenant.name)}` : '新增租客',
        maxWidth: 700,
        fields: [
            { name: 'source', label: '顧客來源', type: 'select', required: !isEdit || !!tenant.source, span: 2, options: sourceOptions, value: isEdit ? tenant.source : sourceOptions[0]?.value, hint: '從哪邊聯絡我們的（系統設定可新增來源）' },
            { name: 'name', label: '姓名', type: 'text', required: true },
            { name: 'phone', label: '電話', type: 'tel', required: false, placeholder: '例：0912-345-678' },
            { name: 'email', label: '電子郵件', type: 'email', required: false, span: 2 },
            { name: 'status', label: '狀態', type: 'select', required: !isEdit || !!tenant.status, options: statuses, value: isEdit ? tenant.status : '待入住' },
            { name: 'currentProperty', label: '目前物件', type: 'select', options: propertyOptions, hint: '可選擇住客所在物件' },
            { name: 'emergencyContact', label: '緊急聯絡人', type: 'text', span: 2, placeholder: '例：王小明 (0911-222-333)' },
            ...(isEdit ? TENANT_TRACKING.map(field => ({ name: field.key, label: field.label, type: 'checkbox' })) : []),
            { name: 'note', label: '備註', type: 'textarea', span: 2, rows: 3, placeholder: '寫一些關於這位租客的備忘（個性、特殊狀況、注意事項…）' }
        ],
        values: { ...tenant, ...trackingValues },
        submitLabel: isEdit ? '儲存變更' : '建立',
        onClose: () => { if (updated) onUpdated?.(updated); },
        onSubmit: (values) => {
            if (isEdit) {
                TENANT_TRACKING.forEach(field => {
                    const checked = values[field.key];
                    if (checked === trackingValues[field.key]) delete values[field.key];
                    else values[field.key] = checked ? field.checked : field.unchecked;
                });
                updated = store.updateTenant(tenant.id, values);
                if (!updated) {
                    showToast('找不到這筆租客資料，請重新開啟。', 'warning');
                    return false;
                }
                showToast(`已更新：${values.name}`, 'success');
            } else {
                const created = store.addTenant(values);
                showToast(`已新增租客：${created.name}`, 'success');
                if (onCreated) onCreated(created);
            }
            refreshView();
        }
    });
}

export function showTenantDetails(id) {
    if (!canHelperView('tenants')) return;
    const t = (isOperationsReadOnly() ? filterTenantsByMode(mockData.tenants) : mockData.tenants).find(x => x.id === id);
    if (!t) return;
    const canEdit = !isOperationsReadOnly();
    const statusClass = t.status === '居住中' ? 'success' : t.status === '待入住' ? 'warning' : 'info';

    // 入住紀錄 — 該租客所有合約（含 active / renewed / terminated），按起始日新→舊
    const visibleContracts = isOperationsReadOnly()
        ? filterContractsByMode(mockData.contracts)
        : mockData.contracts;
    const allContracts = visibleContracts
        .filter(c => c.tenant === t.name)
        .sort((a, b) => (b.startDate || '').localeCompare(a.startDate || ''));

    const today = new Date().toISOString().slice(0, 10);
    const stateLabel = (c) => {
        if (c.renewalState === 'terminated') return { text: '已退租', cls: 'info' };
        if (c.renewalState === 'renewed') return { text: '已續約', cls: 'primary' };
        if (c.endDate && c.endDate < today) return { text: '已過期', cls: 'danger' };
        if (c.startDate && c.startDate > today) return { text: '未開始', cls: 'warning' };
        return { text: '進行中', cls: 'success' };
    };

    // 偵測「歷史資料異常金額」— 舊系統匯入時沒有 合約↔床位 概念，amount 欄可能是 null / 總額 / 怪數
    // 規則：amount 為 null/0，或 amount 跟床位設定月租差距超過 50% (>1.5x or <0.5x)
    // 只是視覺提示，不會自動修改資料
    const isAmountSuspect = (c) => {
        const amount = Number(c.amount) || 0;
        if (amount === 0) return { suspect: true, reason: '未填月租 (舊系統匯入)' };
        const bed = mockData.properties.find(p => p.name === c.propertyName);
        const bedRent = Number(bed?.rent) || 0;
        if (bedRent > 0 && (amount > bedRent * 1.5 || amount < bedRent * 0.5)) {
            return { suspect: true, reason: `跟床位月租 $${bedRent.toLocaleString()} 差距大，可能是舊系統匯入時把總額存進月租欄` };
        }
        return { suspect: false };
    };

    const historyRows = allContracts.length === 0
        ? emptyState({ mode: "table-row", colspan: 6, icon: "ph-file-text", title: "尚無入住紀錄", hint: "此租客目前沒有任何合約紀錄" })
        : allContracts.map(c => {
            const s = stateLabel(c);
            const sus = isAmountSuspect(c);
            const payment = contractPaymentStatus(c.id, mockData.invoices, today);
            const amountCell = sus.suspect
                ? `<td style="text-align: right; font-weight: 500; font-style: italic; color: var(--text-muted);" title="⚠ ${sus.reason}（歷史資料，僅供參考）">
                       ${moneyAmount(c.amount || 0)}
                       <i class="ph ph-warning-circle" style="color: var(--color-warning, #b8871f); margin-left: 0.25rem; font-size: 0.9em; vertical-align: -1px;"></i>
                   </td>`
                : `<td style="text-align: right; font-weight: 600;">${moneyAmount(c.amount || 0)}</td>`;
            const paymentMeta = payment.code === 'none'
                ? ''
                : payment.code === 'paid'
                    ? `<small>已收 ${moneyAmount(payment.paid)}</small>`
                    : payment.code === 'partial'
                        ? `<small>已收 ${moneyAmount(payment.paid)}／<strong>尚欠 ${moneyAmount(payment.balance)}</strong>${payment.overdue ? ' · 已逾期' : ''}</small>`
                        : `<small>應收 ${moneyAmount(payment.due)}</small>`;
            return `
                <tr>
                    <td style="font-family: monospace; font-size: var(--text-xs);">
                        <button type="button" class="tenant-history-contract-link" data-action="open-history-contract" data-contract-id="${escapeAttr(c.id)}" title="瀏覽合約 ${escapeAttr(c.id)}，並可進一步編輯">
                            <span>${esc(c.id)}</span>
                        </button>
                    </td>
                    <td>${(c.propertyName || '—').replace('聚空間 - ', '')}</td>
                    <td style="font-size: var(--text-xs); color: var(--text-secondary);">${c.startDate || '—'} ~ ${c.endDate || '—'}</td>
                    ${amountCell}
                    <td><span class="status-badge ${s.cls}" style="font-size: var(--text-2xs);">${s.text}</span></td>
                    <td class="tenant-payment-cell">
                        <span class="status-badge ${payment.cls}" style="font-size: var(--text-2xs);">${payment.label}</span>
                        ${paymentMeta ? `<span class="tenant-payment-meta">${paymentMeta}</span>` : ''}
                    </td>
                </tr>
            `;
        }).join('');

    const historyHtml = `
        <div style="margin-top: 1.5rem;">
            <h3 style="font-size: var(--text-md); font-weight: 600; margin: 0 0 0.6rem; color: var(--text-main); display: flex; align-items: center; gap: 0.4rem;">
                <i class="ph ph-clock-counter-clockwise"></i> 入住紀錄
                <span style="font-size: var(--text-2xs); color: var(--text-muted); font-weight: 400;">共 ${allContracts.length} 筆</span>
            </h3>
            <div class="tenant-history-scroll">
                <table style="width: 100%; border-collapse: collapse; font-size: var(--text-sm);">
                    <thead>
                        <tr style="background: var(--bg-tertiary);">
                            <th style="padding: 0.45rem 0.6rem; text-align: left; color: var(--text-muted); font-weight: 600;">合約</th>
                            <th style="padding: 0.45rem 0.6rem; text-align: left; color: var(--text-muted); font-weight: 600;">床位</th>
                            <th style="padding: 0.45rem 0.6rem; text-align: left; color: var(--text-muted); font-weight: 600;">期間</th>
                            <th style="padding: 0.45rem 0.6rem; text-align: right; color: var(--text-muted); font-weight: 600;">月租</th>
                            <th style="padding: 0.45rem 0.6rem; text-align: left; color: var(--text-muted); font-weight: 600;">狀態</th>
                            <th style="padding: 0.45rem 0.6rem; text-align: left; color: var(--text-muted); font-weight: 600;">繳款狀況</th>
                        </tr>
                    </thead>
                    <tbody>${historyRows}</tbody>
                </table>
            </div>
        </div>
    `;

    // 身分證狀態 + 後台人工補件。AI 失敗的住客會明確顯示「待管理員補件」。
    const idCardStatus = t.idCardStatus || (t.idCardFrontPath ? 'uploaded' : 'missing');
    const idStatusBadge = idCardStatus === 'uploaded'
        ? '<span class="status-badge success" style="font-size: var(--text-2xs);"><i class="ph-fill ph-check-circle"></i> 已上傳</span>'
        : idCardStatus === 'pending_admin_upload'
            ? '<span class="status-badge warning" style="font-size: var(--text-2xs);"><i class="ph-fill ph-warning-circle"></i> 待管理員補件</span>'
            : '<span class="status-badge muted" style="font-size: var(--text-2xs);"><i class="ph ph-file-dashed"></i> 未上傳</span>';
    const fallbackTime = t.idCardFallbackDeclaredAt
        ? `<small style="color: var(--color-warning-text); font-size: var(--text-2xs);">住客於 ${esc(String(t.idCardFallbackDeclaredAt).slice(0, 10))} 表示已將證件傳給小編</small>`
        : '';
    const idCardHtml = `
        <div style="display: flex; gap: 0.5rem; align-items: center; flex-wrap: wrap;">
            ${idStatusBadge}
            ${t.idCardFrontPath ? `<button class="btn btn-outline" style="padding: 0.25rem 0.55rem; font-size: var(--text-xs);" data-action="view-id-card" data-path="${escapeAttr(t.idCardFrontPath)}" data-side="正面"><i class="ph ph-eye"></i> 查看正面</button>` : ''}
            ${t.idCardBackPath ? `<button class="btn btn-outline" style="padding: 0.25rem 0.55rem; font-size: var(--text-xs);" data-action="view-id-card" data-path="${escapeAttr(t.idCardBackPath)}" data-side="反面"><i class="ph ph-eye"></i> 查看反面</button>` : ''}
            <label class="btn btn-outline" data-write style="padding: 0.25rem 0.55rem; font-size: var(--text-xs); cursor: pointer;">
                <input type="file" accept="image/jpeg,image/png,image/webp" data-action="upload-id-card" data-side="front" hidden>
                <i class="ph ph-upload-simple"></i> ${t.idCardFrontPath ? '更換正面' : '上傳正面'}
            </label>
            <label class="btn btn-outline" data-write style="padding: 0.25rem 0.55rem; font-size: var(--text-xs); cursor: pointer;">
                <input type="file" accept="image/jpeg,image/png,image/webp" data-action="upload-id-card" data-side="back" hidden>
                <i class="ph ph-upload-simple"></i> ${t.idCardBackPath ? '更換反面' : '上傳反面'}
            </label>
            ${t.idCardUploadedAt ? `<small style="color: var(--text-muted); font-size: var(--text-2xs);">${esc(String(t.idCardUploadedAt).slice(0, 10))} 上傳</small>` : ''}
            ${fallbackTime}
        </div>`;

    openDetailModal({
        title: '租客詳細資料',
        maxWidth: 780,
        footerHtml: canEdit ? '<button type="button" class="btn btn-primary" data-action="edit-tenant-details"><i class="ph ph-pencil-simple" aria-hidden="true"></i> 編輯資料</button>' : '',
        items: [
            { label: '租客編號', value: esc(t.id) },
            { label: '姓名', value: esc(t.name) },
            { label: '顧客來源', value: t.source ? `<span class="status-badge info">${esc(t.source)}</span>` : '<span style="color: var(--text-muted)">未填</span>' },
            { label: '電話', value: t.phone ? `<a href="tel:${t.phone.replace(/\D/g,'')}">${esc(t.phone)}</a>` : '—' },
            { label: '電子郵件', value: t.email ? `<a href="mailto:${esc(t.email)}">${esc(t.email)}</a>` : '—' },
            { label: '狀態', value: `<span class="status-badge ${statusClass}">${esc(t.status || '未標示')}</span>` },
            { label: '目前物件', value: esc(t.currentProperty || '無') },
            { label: '緊急聯絡人', value: esc(t.emergencyContact || '無') },
            ...TENANT_TRACKING.map(field => ({
                label: field.title,
                value: `<label class="tenant-tracking-check">
                    <input type="checkbox" data-tenant-tracking="${field.key}"
                        ${t[field.key] === field.checked ? 'checked' : ''} ${canEdit ? '' : 'disabled'}>
                    <span>${field.label}</span>
                </label>`
            })),
            { label: 'LINE 綁定', value: (t.lineUserId
                ? `<span class="status-badge success"><i class="ph-fill ph-check-circle"></i> 已綁定</span>${t.lineDisplayName ? ` · ${esc(t.lineDisplayName)}` : ''}`
                : '<span style="color: var(--text-muted)">未綁定</span>')
                + (canEdit ? ` <button class="btn btn-outline" data-action="merge-line"><i class="ph ph-link"></i> 合併其他 LINE 綁定紀錄</button>` : '')
                + (canEdit && t.lineUserId ? ` <button class="btn btn-outline" data-action="unbind-line"><i class="ph ph-link-break"></i> 解除綁定</button>` : '') },
            ...(isHelper() ? [] : [{ label: '身分證 (浮水印)', value: idCardHtml }]),
            { label: '備註', value: t.note
                ? `<span style="white-space: pre-wrap; color: var(--text-main);">${esc(t.note)}</span>`
                : '<span style="color: var(--text-muted)">無</span>' }
        ],
        extraHtml: historyHtml,
        onMount: (overlay, close) => {
            if (canEdit) TENANT_TRACKING.forEach(field => {
                const checkbox = overlay.querySelector(`[data-tenant-tracking="${field.key}"]`);
                checkbox.addEventListener('change', () => {
                    if (isOperationsReadOnly()) {
                        checkbox.checked = !checkbox.checked;
                        return;
                    }
                    const value = checkbox.checked ? field.checked : field.unchecked;
                    if (!store.updateTenant(id, { [field.key]: value })) {
                        checkbox.checked = !checkbox.checked;
                        showToast('找不到這筆租客資料，請重新開啟。', 'warning');
                        return;
                    }
                    showToast('已更新租客資料', 'success');
                });
            });
            overlay.querySelector('[data-action="edit-tenant-details"]')?.addEventListener('click', () => {
                const latest = mockData.tenants.find(item => item.id === id);
                if (!latest) return;
                showTenantForm(latest, { onUpdated: () => {
                    if (!overlay.isConnected || overlay.classList.contains('is-closing')) return;
                    close();
                    showTenantDetails(id);
                } });
            });
            overlay.querySelectorAll('[data-action="open-history-contract"]').forEach(btn => {
                btn.addEventListener('click', async () => {
                    const contractId = btn.dataset.contractId;
                    close();
                    const { showContractDetails } = await import('./contracts.js');
                    setTimeout(() => showContractDetails(contractId), 80);
                });
            });
            overlay.querySelectorAll('[data-action="view-id-card"]').forEach(btn => {
                btn.addEventListener('click', () => openIdCard(btn.dataset.path, btn.dataset.side));
            });
            overlay.querySelectorAll('[data-action="upload-id-card"]').forEach(input => {
                input.addEventListener('change', async () => {
                    const file = input.files?.[0];
                    if (!file) return;
                    input.disabled = true;
                    try {
                        await uploadTenantIdCard(t, input.dataset.side, file);
                        close();
                        refreshView();
                        setTimeout(() => showTenantDetails(id), 80);
                    } finally {
                        input.disabled = false;
                    }
                });
            });
            overlay.querySelector('[data-action="merge-line"]')?.addEventListener('click', () => {
                showLineMergePicker(id);
            });
            overlay.querySelector('[data-action="unbind-line"]')?.addEventListener('click', () => {
                confirmUnbindLine(id, close);
            });
        }
    });
}

// 解除 LINE 綁定 — 只清掉這筆租客的 LINE 欄位, 不刪租客 (綁錯人時手動拆開, 讓對的人重新綁)
function confirmUnbindLine(tenantId, closeDetail) {
    if (isOperationsReadOnly()) return;
    const t = mockData.tenants.find(x => x.id === tenantId);
    if (!t || !t.lineUserId) return;
    openConfirm({
        title: '解除 LINE 綁定',
        message: `確定解除 <strong>${esc(t.name)}</strong> 的 LINE 綁定（${esc(t.lineDisplayName || t.lineUserId)}）？<br>只會拿掉這筆的 LINE，<strong>不會刪除租客</strong>；對方之後可用 LIFF 重新綁到正確的人。`,
        danger: true,
        confirmLabel: '解除綁定',
        onConfirm: () => {
            store.updateTenant(tenantId, { lineUserId: null, lineDisplayName: null, linePictureUrl: null, lineBoundAt: null });
            showToast(`已解除 ${t.name} 的 LINE 綁定`, 'success');
            if (typeof closeDetail === 'function') closeDetail();
            refreshView();
        }
    });
}

// 合併 picker: 列出所有已綁 LINE 的租客 (可能重複紀錄), 挑一個把其 LINE 綁定轉移到當前 tenant
function showLineMergePicker(targetTenantId) {
    if (isOperationsReadOnly()) return;
    const target = mockData.tenants.find(t => t.id === targetTenantId);
    if (!target) return;

    // 候選: 已綁 LINE 的租客, 排除 target 自己
    const candidates = mockData.tenants
        .filter(t => t.lineUserId && t.id !== targetTenantId)
        .sort((a, b) => {
            // 同名優先, 其次同電話, 再來按建立時間新→舊
            const aMatch = (a.name === target.name ? 100 : 0) + (a.phone && a.phone === target.phone ? 50 : 0);
            const bMatch = (b.name === target.name ? 100 : 0) + (b.phone && b.phone === target.phone ? 50 : 0);
            return bMatch - aMatch;
        });

    if (candidates.length === 0) {
        openConfirm({
            title: '沒有可合併的紀錄',
            message: '目前沒有其他已綁定 LINE 的租客紀錄可供合併。',
            confirmLabel: '知道了',
            hideCancel: true
        });
        return;
    }

    const bodyHtml = `
        <div style="margin-bottom: 0.75rem; color: var(--text-secondary); font-size: var(--text-sm);">
            把「<strong>${target.name}</strong>」跟以下已註冊 LINE 的紀錄合併，會把 LINE 綁定 + 身分證資料轉過來，然後<strong style="color: var(--color-danger);">刪掉來源那筆</strong>。
        </div>
        <div class="search-bar" style="margin-bottom: 0.75rem; width: 100%;">
            <i class="ph ph-magnifying-glass"></i>
            <input type="text" id="merge-picker-search" placeholder="搜尋姓名 / 電話 / LINE 顯示名..." autocomplete="off" style="font-size: var(--text-base);">
        </div>
        <div id="merge-picker-count" style="font-size: var(--text-xs); color: var(--text-muted); margin-bottom: 0.35rem;">共 ${candidates.length} 筆</div>
        <div class="merge-candidate-list" style="display: flex; flex-direction: column; gap: 0.5rem; max-height: 400px; overflow-y: auto;">
            ${candidates.map(c => {
                const nameMatch = c.name === target.name;
                const phoneMatch = c.phone && c.phone === target.phone;
                const matchBadge = nameMatch && phoneMatch
                    ? '<span class="status-badge success" style="font-size: var(--text-2xs);">✓ 姓名+電話都相符</span>'
                    : nameMatch
                        ? '<span class="status-badge success" style="font-size: var(--text-2xs);">同名</span>'
                        : phoneMatch
                            ? '<span class="status-badge warning" style="font-size: var(--text-2xs);">同電話</span>'
                            : '<span class="status-badge info" style="font-size: var(--text-2xs);">名字/電話不同</span>';
                const searchBlob = [c.name, c.phone, c.email, c.lineDisplayName, c.id].filter(Boolean).join(' ').toLowerCase().replace(/"/g, '&quot;');
                return `
                    <button class="btn btn-outline merge-candidate" data-source-id="${c.id}" data-search="${searchBlob}" style="text-align: left; padding: 0.75rem; display: flex; flex-direction: column; gap: 0.25rem; align-items: stretch; height: auto;">
                        <div style="display: flex; justify-content: space-between; gap: 0.5rem;">
                            <strong>${c.name}</strong>
                            ${matchBadge}
                        </div>
                        <div style="font-size: var(--text-xs); color: var(--text-muted);">
                            ${c.id} · ${c.phone || '無電話'} · LINE: ${c.lineDisplayName || '未設'}
                        </div>
                    </button>
                `;
            }).join('')}
            <div id="merge-picker-empty" style="display:none; padding: 1rem; text-align: center; color: var(--text-muted); font-size: var(--text-sm);">
                <i class="ph ph-magnifying-glass"></i> 沒有相符結果
            </div>
        </div>
    `;

    openModal({
        title: `🔗 合併 LINE 綁定 → ${target.name}`,
        maxWidth: 520,
        bodyHtml,
        onMount: (overlay, close) => {
            // 即時過濾候選 — 姓名/電話/email/LINE 顯示名/id
            const searchInput = overlay.querySelector('#merge-picker-search');
            const countEl = overlay.querySelector('#merge-picker-count');
            const emptyEl = overlay.querySelector('#merge-picker-empty');
            const cardEls = overlay.querySelectorAll('.merge-candidate');
            if (searchInput) {
                searchInput.addEventListener('input', () => {
                    const kw = searchInput.value.trim().toLowerCase();
                    let shown = 0;
                    cardEls.forEach(el => {
                        const hit = !kw || (el.dataset.search || '').includes(kw);
                        el.style.display = hit ? '' : 'none';
                        if (hit) shown++;
                    });
                    if (countEl) countEl.textContent = kw ? `符合 ${shown} / ${cardEls.length} 筆` : `共 ${cardEls.length} 筆`;
                    if (emptyEl) emptyEl.style.display = (shown === 0 ? 'block' : 'none');
                });
                setTimeout(() => searchInput.focus(), 100);
            }
            // 實際執行合併 + 復原 toast (fieldChoices 由欄位選擇器決定)
            const runMerge = (source, fieldChoices) => {
                const r = store.mergeTenant(targetTenantId, source.id, { fieldChoices });
                if (!r.ok) { showToast(r.msg, 'danger', 5000); return; }
                refreshView();
                // 順帶關掉背後還開著的租客詳細 modal (該筆資料已合併變動)
                setTimeout(() => {
                    document.querySelectorAll('.modal-overlay:not(.is-closing)').forEach(m => {
                        m.querySelector('.modal-close')?.click();
                    });
                }, 50);
                showUndoToast({
                    message: `已合併 ${source.name} → ${target.name}`,
                    durationMs: 10000,
                    onUndo: () => {
                        const u = store.unmergeTenant({
                            targetSnapshot: r.targetSnapshot,
                            sourceSnapshot: r.sourceSnapshot,
                            mergedTargetId: r.mergedTargetId
                        });
                        if (u.ok) {
                            showToast(`已還原 ${u.restored.join(' / ')}`, 'success');
                            refreshView();
                        } else {
                            showToast(`還原失敗: ${u.msg}`, 'danger', 5000);
                        }
                    },
                    onCommit: () => {
                        // DELETE 已在 mergeTenant 內立即 fire (unique constraint 需要), 這裡不重複
                    }
                });
            };
            overlay.querySelectorAll('[data-source-id]').forEach(btn => {
                btn.addEventListener('click', () => {
                    const sourceId = btn.dataset.sourceId;
                    const source = mockData.tenants.find(t => t.id === sourceId);
                    if (!source) return;
                    close();
                    showMergeFieldChooser(target, source, (fieldChoices) => runMerge(source, fieldChoices));
                });
            });
        }
    });
}

// 點「正面/反面」→ 取 5 分鐘 signed URL 開新分頁
async function openIdCard(path, side) {
    if (!path) return;
    try {
        const { supabase } = await import('../supabase.js');
        const { data, error } = await supabase.storage
            .from('id-cards')
            .createSignedUrl(path, 300); // 5 分鐘
        if (error) throw error;
        if (!data?.signedUrl) throw new Error('未取得 signed URL');
        window.open(data.signedUrl, '_blank', 'noopener');
    } catch (e) {
        console.error('[openIdCard]', e);
        const { showToast } = await import('../utils/ui.js');
        showToast(`無法開啟身分證${side}：${e.message}`, 'danger', 5000);
    }
}

// 管理員人工補件：後台收到住客傳來的證件後，加上同一套用途浮水印再存入 private bucket。
async function watermarkAdminIdCard(file) {
    const allowed = new Set(['image/jpeg', 'image/png', 'image/webp']);
    if (!allowed.has(file?.type)) throw new Error('僅接受 JPG、PNG 或 WEBP 圖片');
    if (file.size > 12 * 1024 * 1024) throw new Error('圖片不可超過 12 MB');

    const url = URL.createObjectURL(file);
    let img;
    try {
        img = await new Promise((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = () => reject(new Error('無法讀取圖片，請改用 JPG 或 PNG'));
            el.src = url;
        });
    } finally {
        URL.revokeObjectURL(url);
    }

    const maxDim = 1800;
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    const text = '僅供聚空間合約使用';
    const fontSize = Math.max(18, Math.round(Math.min(canvas.width, canvas.height) * 0.06));
    const range = Math.max(canvas.width, canvas.height) * 1.4;
    ctx.save();
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate(-Math.PI / 6);
    ctx.font = `bold ${fontSize}px "Microsoft JhengHei", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let y = -range; y < range; y += fontSize * 2.6) {
        for (let x = -range; x < range; x += fontSize * (text.length + 4)) {
            ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
            ctx.lineWidth = Math.max(2, fontSize * 0.08);
            ctx.strokeText(text, x, y);
            ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
            ctx.fillText(text, x, y);
        }
    }
    ctx.restore();

    return new Promise((resolve, reject) => canvas.toBlob(
        blob => blob ? resolve(blob) : reject(new Error('圖片處理失敗')),
        'image/jpeg',
        0.88
    ));
}

async function uploadTenantIdCard(tenant, side, file) {
    if (isOperationsReadOnly()) return;
    if (!tenant || !['front', 'back'].includes(side)) return;
    const sideLabel = side === 'front' ? '正面' : '反面';
    try {
        showToast(`正在處理${sideLabel}證件…`, 'info', 2500);
        const blob = await watermarkAdminIdCard(file);
        const { supabase } = await import('../supabase.js');
        const path = `${tenant.id}/${side}_admin_${Date.now()}.jpg`;
        const { error: uploadError } = await supabase.storage
            .from('id-cards')
            .upload(path, blob, { contentType: 'image/jpeg', upsert: false });
        if (uploadError) throw uploadError;

        const nowIso = new Date().toISOString();
        const frontPath = side === 'front' ? path : (tenant.idCardFrontPath || null);
        const backPath = side === 'back' ? path : (tenant.idCardBackPath || null);
        const nextStatus = frontPath ? 'uploaded' : (tenant.idCardStatus || 'missing');
        const dbPatch = {
            id_card_front_path: frontPath,
            id_card_back_path: backPath,
            id_card_uploaded_at: nowIso,
            id_card_status: nextStatus
        };
        const { error: updateError } = await supabase.from('tenants').update(dbPatch).eq('id', tenant.id);
        if (updateError) {
            await supabase.storage.from('id-cards').remove([path]);
            throw updateError;
        }

        const oldPath = side === 'front' ? tenant.idCardFrontPath : tenant.idCardBackPath;
        store.updateTenant(tenant.id, {
            idCardFrontPath: frontPath,
            idCardBackPath: backPath,
            idCardUploadedAt: nowIso,
            idCardStatus: nextStatus
        });
        if (oldPath && oldPath !== path) {
            supabase.storage.from('id-cards').remove([oldPath]).then(({ error }) => {
                if (error) console.warn('[replaceIdCard] old file cleanup failed:', error);
            });
        }
        showToast(`${tenant.name} 的證件${sideLabel}已上傳`, 'success', 4000);
    } catch (e) {
        console.error('[uploadTenantIdCard]', e);
        showToast(`證件${sideLabel}上傳失敗：${e.message}`, 'danger', 6000);
        throw e;
    }
}

// 合併前「逐欄選擇保留哪一邊」對照畫面 (2026-07-31 用戶需求)
// 只列出兩邊「值不一樣 / 只有一邊有值」的欄位, 讓使用者逐欄決定留哪個;
// 值相同的欄位自動處理不列出。選完 → 帶 fieldChoices 呼叫 onConfirm。
function showMergeFieldChooser(target, source, onConfirm) {
    const FIELDS = [
        { key: 'name', label: '姓名', get: t => t.name || '' },
        { key: 'phone', label: '電話', get: t => t.phone || '' },
        { key: 'email', label: 'Email', get: t => t.email || '' },
        { key: 'emergencyContact', label: '緊急聯絡人', get: t => t.emergencyContact || '' },
        { key: 'source', label: '顧客來源', get: t => t.source || '' },
        ...TENANT_TRACKING.map(field => ({
            key: field.key, label: field.title,
            get: t => t[field.key] === field.checked ? field.label : t[field.key] === field.unchecked ? field.negativeLabel : ''
        })),
        { key: 'idCard', label: '身分證照片', get: t => t.idCardFrontPath ? '已上傳' : '' }
    ];
    // 只列出兩邊不一樣的欄位 (含一邊空一邊有值)
    const rows = FIELDS.map(f => {
        const tv = String(f.get(target)).trim();
        const sv = String(f.get(source)).trim();
        if (tv === sv) return null;
        // 預設: 只有一邊有值 → 選有值那邊; 兩邊都有 → 姓名看 source 有無 LINE, 其餘預設現有(target)
        let def;
        if (!tv) def = 'source';
        else if (!sv) def = 'target';
        else if (f.key === 'name') def = source.lineUserId ? 'source' : 'target';
        else def = 'target';
        return { f, tv, sv, def };
    }).filter(Boolean);

    const escv = (s) => esc(s || '（空白）');
    const rowsHtml = rows.map(({ f, tv, sv, def }) => `
        <div style="border:1px solid var(--border-color); border-radius:8px; padding:0.6rem 0.75rem; margin-bottom:0.5rem;">
            <div style="font-size:var(--text-xs); color:var(--text-muted); font-weight:600; margin-bottom:0.4rem;">${f.label}</div>
            <label style="display:flex; align-items:center; gap:0.5rem; padding:0.3rem 0; cursor:pointer;">
                <input type="radio" name="mf-${f.key}" value="target" ${def === 'target' ? 'checked' : ''}>
                <span style="font-size:var(--text-sm);">${escv(tv)} <span style="color:var(--text-muted); font-size:var(--text-2xs);">(現有這筆)</span></span>
            </label>
            <label style="display:flex; align-items:center; gap:0.5rem; padding:0.3rem 0; cursor:pointer;">
                <input type="radio" name="mf-${f.key}" value="source" ${def === 'source' ? 'checked' : ''}>
                <span style="font-size:var(--text-sm);">${escv(sv)} <span style="color:var(--text-muted); font-size:var(--text-2xs);">(來源 ${esc(source.id)})</span></span>
            </label>
        </div>
    `).join('');

    const lineFrom = target.lineUserId ? '現有這筆' : (source.lineUserId ? `來源 ${esc(source.id)}` : '—');
    const bodyHtml = `
        <div style="font-size:var(--text-sm); color:var(--text-secondary); margin-bottom:0.75rem; line-height:1.6;">
            合併到「<strong>${esc(target.name)}</strong>」。下面欄位兩邊不一樣, 請選要保留哪個;
            沒列出的欄位會自動保留有值的一邊。<strong style="color:var(--color-danger);">合併後會刪掉來源那筆</strong> (10 秒內可復原)。
        </div>
        <div style="font-size:var(--text-xs); color:var(--text-muted); margin-bottom:0.75rem;">
            🔗 LINE 綁定保留自 <strong>${lineFrom}</strong> ・ 備註會兩邊合併保留
        </div>
        ${rows.length ? rowsHtml : '<div style="padding:1rem; text-align:center; color:var(--text-muted); font-size:var(--text-sm);">兩邊沒有衝突的欄位, 直接合併即可。</div>'}
        <div style="display:flex; gap:0.5rem; justify-content:flex-end; margin-top:1rem;">
            <button class="btn btn-outline" id="mf-cancel">取消</button>
            <button class="btn btn-primary" id="mf-confirm">確認合併</button>
        </div>
    `;
    openModal({
        title: `🔗 選擇要保留的資料`,
        maxWidth: 520,
        bodyHtml,
        onMount: (overlay, close) => {
            overlay.querySelector('#mf-cancel')?.addEventListener('click', close);
            overlay.querySelector('#mf-confirm')?.addEventListener('click', () => {
                const fieldChoices = {};
                rows.forEach(({ f }) => {
                    const sel = overlay.querySelector(`input[name="mf-${f.key}"]:checked`);
                    if (sel) fieldChoices[f.key] = sel.value;
                });
                close();
                onConfirm(fieldChoices);
            });
        }
    });
}

// 「編輯備註」focused modal — 點租客名字打開
// 只能改備註，其他欄位都不能動 (要改其他資料請走完整租客 form)
export function showTenantNoteEditor(tenantId) {
    if (isOperationsReadOnly()) return;
    const t = mockData.tenants.find(x => x.id === tenantId);
    if (!t) return;

    const subtitle = t.currentProperty
        ? `${t.name} · ${t.currentProperty.replace('聚空間 - ', '')}`
        : t.name;
    const initialNote = t.note || '';

    const bodyHtml = `
        <div style="margin-bottom: 0.25rem;">
            <textarea id="tenant-note-input"
                rows="6"
                placeholder="例：作息較晚、對噪音敏感、家人聯絡為長女…"
                style="width: 100%; min-height: 180px; max-height: 50vh; padding: 0.875rem 1rem;
                       border: 1px solid var(--border-color); border-radius: 8px; resize: vertical;
                       font: 0.9375rem/1.6 'Noto Sans TC', -apple-system, sans-serif; color: var(--text-main);
                       background: var(--color-surface); outline: none; box-sizing: border-box;
                       transition: border-color 0.15s, box-shadow 0.15s;">${initialNote.replace(/</g, '&lt;')}</textarea>
        </div>
        <div style="margin-top: 0.5rem; font-size: var(--text-2xs); color: var(--text-muted); display: flex; justify-content: space-between;">
            <span><kbd style="font-family: inherit; padding: 1px 6px; background: var(--bg-tertiary); border-radius: 4px;">Ctrl + Enter</kbd> 儲存</span>
            <span id="tenant-note-count"></span>
        </div>
    `;

    const footerHtml = `
        <button type="button" class="btn btn-outline" data-action="cancel">取消</button>
        <button type="button" class="btn btn-primary" id="tenant-note-save">儲存</button>
    `;

    openModal({
        title: '編輯備註',
        bodyHtml: `<div style="margin: -0.25rem 0 0; padding: 0 0 1rem; font-size: var(--text-base); color: var(--text-muted); border-bottom: 1px dashed var(--border-color); margin-bottom: 1rem;">${esc(subtitle)}</div>${bodyHtml}`,
        footerHtml,
        maxWidth: 480,
        lockOutsideClose: true,  // 打 200 字打到一半點外面會整段消失 — 鎖住，震動提醒
        onMount: (overlay, close) => {
            const textarea = overlay.querySelector('#tenant-note-input');
            const counter = overlay.querySelector('#tenant-note-count');
            const saveBtn = overlay.querySelector('#tenant-note-save');
            const cancelBtn = overlay.querySelector('[data-action="cancel"]');

            // 文字計數 (>200 才顯示)
            const updateCount = () => {
                const len = textarea.value.length;
                counter.textContent = len > 200 ? `${len} 字` : '';
            };
            textarea.addEventListener('input', updateCount);

            // focus ring
            textarea.addEventListener('focus', () => {
                textarea.style.borderColor = 'var(--color-primary)';
                textarea.style.boxShadow = '0 0 0 3px rgba(255, 136, 89, 0.18)';
            });
            textarea.addEventListener('blur', () => {
                textarea.style.borderColor = 'var(--border-color)';
                textarea.style.boxShadow = 'none';
            });

            // 儲存邏輯
            const doSave = () => {
                const newNote = textarea.value.trim();
                store.updateTenant(tenantId, { note: newNote || null });
                // 視覺回饋：按鈕變綠 "已儲存 ✓" 800ms 後關閉 + 重整
                saveBtn.textContent = '已儲存 ✓';
                saveBtn.style.background = 'var(--color-success)';
                saveBtn.disabled = true;
                setTimeout(() => {
                    close();
                    refreshView();
                }, 800);
            };

            saveBtn.addEventListener('click', doSave);
            cancelBtn.addEventListener('click', close);

            // Ctrl/Cmd + Enter 快捷鍵
            textarea.addEventListener('keydown', (e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                    e.preventDefault();
                    doSave();
                }
            });

            // 預設 focus + 游標到結尾
            setTimeout(() => {
                textarea.focus();
                textarea.setSelectionRange(textarea.value.length, textarea.value.length);
            }, 50);
            updateCount();
        }
    });
}

function confirmDelete(id) {
    const t = mockData.tenants.find(x => x.id === id);
    if (!t) return;
    openConfirm({
        title: '刪除租客',
        message: `確定要刪除 <strong>${t.name}</strong> 的紀錄嗎？此動作無法還原。`,
        danger: true,
        confirmLabel: '確定刪除',
        onConfirm: () => {
            store.deleteTenant(id);
            showToast('已刪除租客', 'success');
            refreshView();
        }
    });
}

export function initTenantActions(scope) {
    scope.querySelector('#btn-new-tenant')?.addEventListener('click', () => showTenantForm());
    scope.querySelectorAll('.tenant-action').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const action = e.currentTarget.dataset.action;
            if (isOperationsReadOnly() && action !== 'view') return;
            const id = e.currentTarget.dataset.id;
            const tenant = mockData.tenants.find(t => t.id === id);
            if (!tenant) return;
            if (action === 'view') showTenantDetails(id);
            if (action === 'edit') showTenantForm(tenant);
            if (action === 'delete') confirmDelete(id);
        });
    });
}
