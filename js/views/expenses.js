// 館務報帳：依館別獨立記錄支出、代墊與零用金收入，不併入主帳務。
import { supabase } from '../supabase.js';
import { getSortedBuildings, mockData } from '../data.js';
import { getSession } from '../auth.js';
import { getMode } from '../utils/appMode.js';
import { currentModeBuildingIdSet } from '../utils/modeFilter.js';
import { openConfirm, openDetailModal, openFormModal, openModal, showToast } from '../utils/ui.js';
import { escapeHtml as esc, escapeAttr } from '../utils/escape.js';
import { moneyAmount, moneyText } from '../utils/moneyDisplay.js';
import { consumeExpensePrefill } from '../utils/expensePrefill.js';
import { enhanceAmountInput } from '../utils/amountInput.js';
import { emptyState } from '../utils/emptyState.js';
import { initRangePicker } from '../utils/dateRangePicker.js';
import {
    renderReportBuildingHeading, renderReportBuildingTabs, renderReportRangePicker,
    renderReportStatTiles, renderReportTableCard, renderReportTabs
} from '../utils/reportComponents.js';
import { applyRangePreset, RANGE_PRESETS } from './report-state.js';
import {
    buildExpenseBuildingReport,
    expenseClaimMatchesFilter,
    expenseClaimStatusMeta,
    expenseReviewerActions,
    groupExpensePayouts,
    isExpenseIncome
} from '../utils/expenseClaimWorkflow.js';

const TODAY = new Date().toISOString().slice(0, 10);
const CATEGORY_META = {
    energy:            { label: '能源費', icon: 'ph-lightning', tone: 'amber' },
    daily_supplies:    { label: '日用品', icon: 'ph-shopping-bag-open', tone: 'aqua' },
    petty_cash_income: { label: '零用金收入', icon: 'ph-money', tone: 'green' },
    cleaning_supplies: { label: '清潔用品（舊）', icon: 'ph-sparkle', tone: 'aqua' },
    repair_supplies:   { label: '維修耗材', icon: 'ph-toolbox', tone: 'slate' },
    transport:         { label: '交通費', icon: 'ph-bus', tone: 'blue' },
    other:             { label: '其他支出', icon: 'ph-dots-three-circle', tone: 'slate' }
};
const EXPENSE_CATEGORY_OPTIONS = ['energy', 'daily_supplies'];
const FUNDING_META = {
    petty_cash: { label: '零用金', icon: 'ph-coins' },
    personal:   { label: '個人代墊', icon: 'ph-hand-coins' },
    company:    { label: '公司支付（舊）', icon: 'ph-buildings' }
};
const FUNDING_OPTIONS = ['personal', 'petty_cash'];
const RECEIPT_MARKERS = [
    { key: 'printed', field: 'receiptPrintedAt', label: '已列印' },
    { key: 'paper_received', field: 'receiptPaperReceivedAt', label: '已收紙本' }
];
const OWNER_TABS = [
    { key: 'review', icon: 'ph-stamp', label: '審核與請款' },
    { key: 'payouts', icon: 'ph-hand-coins', label: '小幫手請款' },
    { key: 'report', icon: 'ph-chart-bar', label: '各館報表' }
];
const PAYOUT_ACTIONS = { rent_deduction: '從房費扣除', pay: '已付款' };

let claims = [];
let isLoading = true;
let loadError = '';
let activeFilter = 'all';
let activeBuilding = 'all';
let currentSession = null;
let realtimeChannel = null;
let initializedFilterRole = '';
let claimsLoadId = 0;
let ownerSection = 'review';
let payoutPerson = null;
let showPayoutHistory = false;
let payoutBatchRunning = false;
const payoutSelection = new Set();
let reportBuilding = 'all';
let reportReceiptFilter = 'all';
const expenseRangeState = {};
applyRangePreset('thisMonth', expenseRangeState);
const expenseRangePresets = RANGE_PRESETS.map(preset => preset.key === 'all' ? {
    ...preset,
    compute() {
        const range = preset.compute();
        const modeIds = currentModeBuildingIdSet();
        for (const claim of claims) {
            if (!modeIds.has(claim.buildingId) || !claim.expenseDate) continue;
            if (claim.expenseDate < range.start) range.start = claim.expenseDate;
            if (claim.expenseDate > range.end) range.end = claim.expenseDate;
        }
        return range;
    }
} : preset);
const rangePickerCleanups = new WeakMap();
const reportPageSize = 50;
let reportLimit = reportPageSize;

function isReviewer() {
    return ['owner', 'admin'].includes(window.__currentRole);
}

function isIncome(claim) {
    return isExpenseIncome(claim);
}

function buildingName(id) {
    return mockData.buildings.find(b => b.id === id)?.name || id || '—';
}

function scopedBuildings() {
    const ids = currentModeBuildingIdSet(getMode());
    return (mockData.buildings || [])
        .filter(b => ids.has(b.id) && b.status !== 'inactive')
        .sort((a, b) => (a.order || 0) - (b.order || 0) || a.name.localeCompare(b.name));
}

function normalizeClaim(row) {
    return {
        id: row.id,
        buildingId: row.building_id,
        expenseDate: row.expense_date,
        category: row.category,
        fundingSource: row.funding_source,
        amount: Number(row.amount) || 0,
        merchant: row.merchant || '',
        description: row.description || '',
        receiptPath: row.receipt_path || '',
        receiptName: row.receipt_name || '',
        receiptMime: row.receipt_mime || '',
        receiptPrintedAt: row.receipt_printed_at || null,
        receiptPaperReceivedAt: row.receipt_paper_received_at || null,
        status: row.status,
        submittedBy: row.submitted_by,
        submittedByEmail: row.submitted_by_email || '',
        submittedByName: row.submitted_by_name || row.submitted_by_email || '',
        submittedAt: row.submitted_at,
        reviewedByEmail: row.reviewed_by_email || '',
        reviewedAt: row.reviewed_at,
        reviewNote: row.review_note || '',
        settlementMethod: row.settlement_method || '',
        invoiceId: row.invoice_id || ''
    };
}

function formatDateTime(value) {
    if (!value) return '—';
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? value : d.toLocaleString('zh-TW', {
        month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
    });
}

function quickActionHtml() {
    const actions = [
        { category: 'energy', funding: 'personal', label: '能源費', hint: '水、電、瓦斯等費用', icon: 'ph-lightning', tone: 'amber' },
        { category: 'daily_supplies', funding: 'personal', label: '日用品', hint: '清潔品與館內補給', icon: 'ph-shopping-bag-open', tone: 'aqua' },
        { category: 'daily_supplies', funding: 'petty_cash', label: '零用金支出', hint: '以館內零用金付款', icon: 'ph-coins', tone: 'blue' },
        { type: 'income', label: '新增收入', hint: '烘衣機等收入存入零用金', icon: 'ph-money', tone: 'coral' }
    ];
    return actions.map(a => `
        <button type="button" class="expense-quick-card tone-${a.tone} helper-authorized-write"
                data-expense-create data-entry-type="${a.type || 'expense'}" data-category="${a.category || ''}" data-funding="${a.funding || ''}">
            <span class="expense-quick-icon"><i class="ph ${a.icon}" aria-hidden="true"></i></span>
            <span class="expense-quick-copy"><strong>${a.label}</strong><small>${a.hint}</small></span>
            <i class="ph ph-arrow-right expense-quick-arrow" aria-hidden="true"></i>
        </button>
    `).join('');
}

function claimActionHtml(claim, reportOnly = false) {
    const buttons = [];
    if (claim.receiptPath) {
        buttons.push(`<button type="button" class="btn btn-outline btn-xs" data-expense-action="receipt" data-id="${escapeAttr(claim.id)}" title="開啟發票／收據"><i class="ph ph-file-image"></i><span>發票</span></button>`);
    }
    buttons.push(`<button type="button" class="btn btn-outline btn-xs" data-expense-action="detail" data-id="${escapeAttr(claim.id)}" title="查看報帳內容"><i class="ph ph-eye"></i><span>詳情</span></button>`);
    if (window.__currentRole === 'owner') {
        buttons.push(`<button type="button" class="btn btn-outline btn-xs" data-expense-action="receipt-markers" data-id="${escapeAttr(claim.id)}"><i class="ph ph-clipboard-text" aria-hidden="true"></i><span>單據處理</span></button>`);
    }
    if (!reportOnly && isReviewer()) {
        const actions = expenseReviewerActions(claim);
        if (actions.includes('approve')) {
            buttons.push(`<button type="button" class="btn btn-outline btn-xs btn-success" data-expense-action="approve" data-id="${escapeAttr(claim.id)}" title="審核通過，進入付款處理"><i class="ph ph-check-circle"></i><span>審核通過</span></button>`);
        }
        if (actions.includes('pay')) {
            buttons.push(`<button type="button" class="btn btn-outline btn-xs btn-success" data-expense-action="pay" data-id="${escapeAttr(claim.id)}" title="確認款項已支付"><i class="ph ph-bank"></i><span>已付款</span></button>`);
        }
        if (actions.includes('rent_deduction')) {
            buttons.push(`<button type="button" class="btn btn-outline btn-xs expense-rent-deduction" data-expense-action="rent_deduction" data-id="${escapeAttr(claim.id)}" title="記錄為從小幫手房費扣除"><i class="ph ph-house-line"></i><span>從房費扣除</span></button>`);
        }
        if (actions.includes('confirm')) {
            const label = isIncome(claim) ? '確認收入' : '確認零用金支出';
            const icon = isIncome(claim) ? 'ph-money' : 'ph-coins';
            buttons.push(`<button type="button" class="btn btn-outline btn-xs btn-success" data-expense-action="confirm" data-id="${escapeAttr(claim.id)}" title="${label}"><i class="ph ${icon}"></i><span>${label}</span></button>`);
        }
        if (actions.includes('reject')) {
            buttons.push(`<button type="button" class="btn btn-outline btn-xs btn-danger" data-expense-action="reject" data-id="${escapeAttr(claim.id)}" title="退回"><i class="ph ph-arrow-u-up-left"></i><span>退回</span></button>`);
        }
    }
    if (!reportOnly && (isReviewer() || claim.submittedBy === currentSession?.user?.id)) {
        buttons.push(`<button type="button" class="btn btn-outline btn-xs btn-danger" data-expense-action="delete" data-id="${escapeAttr(claim.id)}" title="刪除紀錄"><i class="ph ph-trash"></i><span>刪除</span></button>`);
    }
    return `<div class="row-action-group">${buttons.join('')}</div>`;
}

function filteredClaims() {
    const modeIds = currentModeBuildingIdSet(getMode());
    return claims
        .filter(c => modeIds.has(c.buildingId) && (activeBuilding === 'all' || c.buildingId === activeBuilding))
        .filter(c => expenseClaimMatchesFilter(c, activeFilter));
}

function claimsTableHtml(rows, { reportOnly = false, selectablePayouts = false } = {}) {
    if (!rows.length) {
        if (reportOnly) return emptyState({
            mode: 'table-row', colspan: selectablePayouts ? 8 : 7, icon: 'ph-receipt',
            title: selectablePayouts ? '目前沒有未結代墊' : '目前沒有符合的報帳',
            hint: selectablePayouts ? '可切換至全部明細查看處理紀錄。' : '可調整日期區間、館別或單據狀態。'
        });
        const hint = isReviewer() ? '目前篩選條件下沒有需要處理的帳款。' : '點上方快速入口建立第一筆。';
        return `<tr><td colspan="7"><div class="expense-empty"><i class="ph ph-receipt"></i><strong>目前沒有符合的報帳</strong><span>${hint}</span></div></td></tr>`;
    }
    return rows.map(c => {
        const category = CATEGORY_META[c.category] || CATEGORY_META.other;
        const funding = FUNDING_META[c.fundingSource] || FUNDING_META.company;
        const status = expenseClaimStatusMeta(c);
        const secondaryClass = reportOnly ? 'cell-sub' : 'expense-cell-sub';
        const categoryHtml = `<i class="ph ${category.icon}" aria-hidden="true"></i> ${category.label}`;
        const amount = (isIncome(c) ? '+' : '') + moneyAmount(c.amount);
        return `
            <tr data-status="${esc(c.status)}" data-search="${escapeAttr([c.merchant, c.description, c.submittedByName, buildingName(c.buildingId)].join(' ').toLowerCase())}">
                ${selectablePayouts ? `<td>${expenseReviewerActions(c).includes('rent_deduction')
                    ? `<input type="checkbox" data-payout-claim="${escapeAttr(c.id)}" aria-label="選取 ${escapeAttr(c.merchant || c.expenseDate)} ${escapeAttr(moneyText(c.amount))}" ${payoutSelection.has(c.id) ? 'checked' : ''}>`
                    : ''}</td>` : ''}
                <td><strong${reportOnly ? ' style="white-space: nowrap;"' : ''}>${esc(c.expenseDate)}</strong><div class="${secondaryClass}">${esc(formatDateTime(c.submittedAt))} 送出</div></td>
                <td><strong>${esc(buildingName(c.buildingId))}</strong><div class="${secondaryClass}">${esc(c.submittedByName || '—')}</div></td>
                <td>${reportOnly ? categoryHtml : `<span class="expense-category-chip tone-${category.tone}">${categoryHtml}</span>`}<div class="${secondaryClass}"><i class="ph ${funding.icon}" aria-hidden="true"></i> ${funding.label}</div></td>
                <td><strong>${esc(c.merchant || (isIncome(c) ? '未填收入來源' : '未填商家'))}</strong><div class="${secondaryClass}${reportOnly ? '' : ' expense-clamp'}">${esc(c.description || '無備註')}</div></td>
                ${reportOnly
                    ? `<td class="tabular-nums" style="text-align: right; white-space: nowrap;">${amount}</td>`
                    : `<td class="expense-amount ${isIncome(c) ? 'is-income' : ''}">${amount}</td>`}
                <td>
                    <span class="status-badge ${status.cls}"><i class="ph ${status.icon}"></i> ${status.label}</span>
                    ${window.__currentRole === 'owner' ? RECEIPT_MARKERS.filter(marker => c[marker.field]).map(marker =>
                        `<div class="${secondaryClass}"><i class="ph ph-check" aria-hidden="true"></i> ${marker.label}</div>`
                    ).join('') : ''}
                </td>
                <td>${claimActionHtml(c, reportOnly)}</td>
            </tr>`;
    }).join('');
}

function payoutSummaryTiles(ready, awaiting) {
    return renderReportStatTiles([
        { label: '待撥金額', icon: 'ph-hand-coins', value: moneyAmount(ready), caption: '已審核，可付款或記錄房費扣款' },
        { label: '待審核金額', icon: 'ph-clock', value: moneyAmount(awaiting) },
        { label: '未結代墊合計', icon: 'ph-receipt', value: moneyAmount(ready + awaiting) }
    ]);
}

function payoutReportHtml() {
    if (isLoading) return '<div class="report-chart-card" role="status">正在載入小幫手請款…</div>';
    const groups = groupExpensePayouts(claims, currentModeBuildingIdSet());
    const person = groups.get(payoutPerson);
    if (person) {
        const rows = showPayoutHistory
            ? person.rows
            : person.rows.filter(claim => expenseClaimMatchesFilter(claim, 'pending'));
        return `
            ${renderReportBuildingHeading(person.name, '<button type="button" class="btn btn-outline" data-payout-back><i class="ph ph-arrow-left" aria-hidden="true"></i> 返回請款總覽</button>')}
            ${payoutSummaryTiles(person.readyToSettle, person.awaitingReview)}
            ${renderReportTableCard({
                title: '個人代墊明細',
                icon: 'ph-receipt',
                controls: `
                    <label class="flex items-center gap-2 mb-4 text-sm">
                        <input type="checkbox" data-payout-history ${showPayoutHistory ? 'checked' : ''}> 顯示已處理紀錄
                    </label>
                    <div class="flex items-center gap-2 mb-4" style="flex-wrap: wrap;">
                        <strong role="status" data-payout-selection>已選 0 筆 · $0</strong>
                        <button type="button" class="btn btn-primary" data-payout-action="rent_deduction" disabled>批次從房費扣除</button>
                        <button type="button" class="btn btn-outline" data-payout-action="pay" disabled>批次標示已付款</button>
                    </div>`,
                table: `
                    <table class="report-table">
                        <thead style="white-space: nowrap;"><tr>
                            <th><input type="checkbox" data-payout-all aria-label="全選已審核的代墊"></th>
                            <th>日期</th><th>館別／申請人</th><th>類別／付款</th><th style="min-width: 8rem;">內容</th>
                            <th style="text-align: right;">金額</th><th>請款狀態</th><th>操作</th>
                        </tr></thead>
                        <tbody>${claimsTableHtml(rows, { reportOnly: true, selectablePayouts: true })}</tbody>
                    </table>`
            })}
        `;
    }

    const outstanding = [...groups.values()]
        .filter(group => group.readyToSettle || group.awaitingReview)
        .sort((a, b) => b.readyToSettle - a.readyToSettle || b.awaitingReview - a.awaitingReview || a.name.localeCompare(b.name));
    const ready = outstanding.reduce((sum, group) => sum + group.readyToSettle, 0);
    const awaiting = outstanding.reduce((sum, group) => sum + group.awaitingReview, 0);
    return payoutSummaryTiles(ready, awaiting) + renderReportTableCard({
        title: '依小幫手彙總',
        table: `
            <table class="report-table">
                <thead style="white-space: nowrap;"><tr><th>小幫手</th><th style="text-align: right;">待撥金額</th><th style="text-align: right;">待審核</th><th style="text-align: right;">未結代墊合計</th><th>明細</th></tr></thead>
                <tbody>
                    ${outstanding.map(group => `
                        <tr>
                            <td><strong>${esc(group.name)}</strong>${group.email && group.email !== group.name ? `<div class="cell-sub">${esc(group.email)}</div>` : ''}</td>
                            <td style="text-align: right;"><strong>${moneyAmount(group.readyToSettle)}</strong></td>
                            <td style="text-align: right;">${moneyAmount(group.awaitingReview)}</td>
                            <td style="text-align: right;">${moneyAmount(group.readyToSettle + group.awaitingReview)}</td>
                            <td><button type="button" class="btn btn-outline btn-xs" data-payout-person="${escapeAttr(group.id)}" aria-label="查看 ${escapeAttr(group.name)} 的明細">查看明細</button></td>
                        </tr>`).join('') || emptyState({ mode: 'table-row', colspan: 5, title: '目前沒有未結代墊' })}
                </tbody>
            </table>`
    });
}

function buildingReportHtml() {
    if (isLoading) return `<div class="report-chart-card" role="status">${emptyState({
        mode: 'inline', icon: 'ph-clock', title: '正在載入各館報表…'
    })}</div>`;
    const modeIds = currentModeBuildingIdSet();
    const scoped = claims.filter(c => modeIds.has(c.buildingId));
    const buildingIdsWithClaims = new Set(scoped.map(c => c.buildingId));
    const buildings = getSortedBuildings().filter(b =>
        modeIds.has(b.id) && (b.status !== 'inactive' || buildingIdsWithClaims.has(b.id))
    );
    const range = expenseRangeState.viewRange;
    const report = buildExpenseBuildingReport(scoped, buildings.map(b => b.id), range.preset === 'all' ? null : range);
    const selection = buildings.find(b => b.id === reportBuilding);
    const selectedId = selection?.id || 'all';
    const details = selection ? report.byBuilding.get(selectedId) : report.all;
    const visibleDetails = details.rows.filter(claim => {
        if (reportReceiptFilter === 'unprinted') return claim.receiptPath && !claim.receiptPrintedAt;
        const marker = RECEIPT_MARKERS.find(item => item.key === reportReceiptFilter);
        return !marker || Boolean(claim[marker.field]);
    });
    const metrics = [
        { key: 'expenses', label: '支出合計', icon: 'ph-receipt', caption: '依收支日期統計 · 不含已退回' },
        { key: 'outstandingPersonal', label: '未結代墊', icon: 'ph-hand-coins', color: 'var(--color-warning-text)', caption: '待審核或已通過待處理' },
        { key: 'pettySpent', label: '零用金支出', icon: 'ph-arrow-up-right' },
        { key: 'pettyIncome', label: '零用金收入', icon: 'ph-arrow-down-left', color: 'var(--color-success)' }
    ];

    const summaryCells = summary => metrics.map(({ key }) =>
        `<td class="tabular-nums" style="text-align: right;">${summary[key] ? moneyAmount(summary[key]) : ''}</td>`
    ).join('');
    const comparison = !selection && buildings.length ? renderReportTableCard({
        title: '各館收支比較',
        table: `
            <table class="report-table report-pnl-table">
                <thead><tr><th scope="col">館別</th>${metrics.map(({ label }) => `<th scope="col" style="text-align: right;">${label}</th>`).join('')}</tr></thead>
                <tbody>
                    ${buildings.map(building => `
                        <tr tabindex="0" style="cursor: pointer;" data-building-sub="${escapeAttr(building.id)}">
                            <td style="font-weight: 600;">${esc(building.name)}</td>
                            ${summaryCells(report.byBuilding.get(building.id).summary)}
                        </tr>`).join('')}
                    <tr class="pnl-total-row"><td><strong>合計</strong></td>${summaryCells(report.all.summary)}</tr>
                </tbody>
            </table>`
    }) : '';
    const detailTable = renderReportTableCard({
        title: `${selection?.name || '各館'}報帳明細`,
        icon: 'ph-receipt',
        status: `<span class="text-xs text-muted" role="status">共 ${visibleDetails.length} 筆</span>`,
        controls: `
            <label class="flex items-center gap-2 mb-4 text-sm" style="white-space: nowrap;">
                單據狀態
                <select class="form-input" style="width: auto;" data-expense-report-receipt>
                    <option value="all" ${reportReceiptFilter === 'all' ? 'selected' : ''}>全部</option>
                    <option value="unprinted" ${reportReceiptFilter === 'unprinted' ? 'selected' : ''}>有附件待列印</option>
                    ${RECEIPT_MARKERS.map(marker => `<option value="${marker.key}" ${reportReceiptFilter === marker.key ? 'selected' : ''}>${marker.label}</option>`).join('')}
                </select>
            </label>`,
        table: `
            <table class="report-table">
                <thead style="white-space: nowrap;"><tr><th>日期</th><th>館別／申請人</th><th>類別／付款</th><th style="min-width: 8rem;">內容</th><th style="text-align: right;">金額</th><th>請款狀態</th><th>操作</th></tr></thead>
                <tbody>${claimsTableHtml(visibleDetails.slice(0, reportLimit), { reportOnly: true })}</tbody>
            </table>`,
        footer: visibleDetails.length > reportLimit ? '<button type="button" class="btn btn-outline mt-2" data-expense-report-more>顯示更多</button>' : ''
    });

    return `
        ${renderReportRangePicker(expenseRangeState, expenseRangePresets)}
        ${renderReportBuildingTabs(buildings, selectedId)}
        ${selection ? renderReportBuildingHeading(selection.name) : ''}
        ${renderReportStatTiles(metrics.map(metric => ({ ...metric, value: moneyAmount(details.summary[metric.key]) })))}
        ${comparison}
        ${detailTable}`;
}

function contentHtml() {
    const roleKey = isReviewer() ? 'reviewer' : 'helper';
    if (initializedFilterRole !== roleKey) {
        activeFilter = isReviewer() ? 'pending' : 'all';
        initializedFilterRole = roleKey;
    }
    const isOwner = window.__currentRole === 'owner';
    const ownerTabs = isOwner ? renderReportTabs(OWNER_TABS, ownerSection, '館務報帳') : '';
    if (loadError) {
        return `${ownerTabs}<div class="card expense-load-error"><i class="ph ph-warning-circle"></i><strong>報帳資料載入失敗</strong><span>${esc(loadError)}</span><button type="button" class="btn btn-outline" data-expense-retry>重新載入</button></div>`;
    }
    if (isOwner && ownerSection === 'report') return `<div>${ownerTabs}${buildingReportHtml()}</div>`;
    if (isOwner && ownerSection === 'payouts') return `<div>${ownerTabs}${payoutReportHtml()}</div>`;
    const visible = filteredClaims();
    const scoped = claims.filter(c => currentModeBuildingIdSet(getMode()).has(c.buildingId) && (activeBuilding === 'all' || c.buildingId === activeBuilding));
    const monthKey = TODAY.slice(0, 7);
    const valid = scoped.filter(c => c.status !== 'rejected');
    const monthTotal = valid.filter(c => !isIncome(c) && c.expenseDate?.startsWith(monthKey)).reduce((sum, c) => sum + c.amount, 0);
    const reviewCount = scoped.filter(c => c.status === 'submitted').length;
    const actionCount = scoped.filter(c => c.status === 'approved').length;
    const completedCount = scoped.filter(c => c.status === 'reimbursed').length;
    const rejectedCount = scoped.filter(c => c.status === 'rejected').length;
    const pendingCount = reviewCount + actionCount;
    const pendingAmount = scoped.filter(c => ['submitted', 'approved'].includes(c.status) && !isIncome(c)).reduce((sum, c) => sum + c.amount, 0);
    const payoutTotal = valid.filter(c => !isIncome(c) && c.fundingSource === 'personal' && c.status !== 'reimbursed').reduce((sum, c) => sum + c.amount, 0);
    const pettyIncome = valid.filter(isIncome).reduce((sum, c) => sum + c.amount, 0);
    const pettySpent = valid.filter(c => !isIncome(c) && c.fundingSource === 'petty_cash').reduce((sum, c) => sum + c.amount, 0);
    const buildingOptions = scopedBuildings();

    return `
        <div>
        ${ownerTabs}
        <section class="expense-intro ${isReviewer() ? 'is-reviewer' : ''}">
            <div>
                <span class="expense-eyebrow">${isReviewer() ? '審核工作台' : '小幫手工作台'}</span>
                <h2>${isReviewer() ? '待審核帳款與請款處理' : '拍下單據，留下每筆館務收支。'}</h2>
                <p>${isReviewer() ? '先核對館別、單據與金額，再決定付款、從房費扣除或退回補件。' : '支出送出後，可在下方追蹤審核、付款與房費扣除狀態。'}</p>
            </div>
            <div class="expense-intro-mark" aria-hidden="true"><i class="ph ${isReviewer() ? 'ph-stamp' : 'ph-receipt'}"></i><span>${isReviewer() ? 'REVIEW' : 'CLAIM'}</span></div>
        </section>
        </div>

        ${!isReviewer() ? `<section class="expense-quick-section" aria-labelledby="expense-quick-title">
            <h3 class="expense-quick-title" id="expense-quick-title">快速新增記帳</h3>
            <div class="expense-quick-grid">
                ${quickActionHtml()}
            </div>
        </section>` : ''}

        <section class="expense-metrics">
            ${isReviewer() ? `
                <div class="is-attention"><span>待審核</span><strong>${reviewCount}</strong><small>筆新申請</small></div>
                <div><span>待處理</span><strong>${actionCount}</strong><small>筆已通過申請</small></div>
                <div><span>待處理金額</span><strong>${moneyAmount(pendingAmount)}</strong><small>不含收入</small></div>
                <div><span>已完成</span><strong>${completedCount}</strong><small>筆請款紀錄</small></div>
            ` : `
                <div><span>待處理</span><strong>${pendingCount}</strong><small>筆紀錄</small></div>
                <div><span>本月支出</span><strong>${moneyAmount(monthTotal)}</strong><small>不含已退回</small></div>
                <div><span>零用金餘額</span><strong>${moneyAmount(pettyIncome - pettySpent)}</strong><small>收入扣除使用</small></div>
                <div><span>代撥代墊</span><strong>${moneyAmount(payoutTotal)}</strong><small>尚未完成請款</small></div>
            `}
        </section>

        <section class="card expense-ledger-card">
            <div class="expense-ledger-head">
                <div><span class="expense-eyebrow">${isReviewer() ? '小幫手支出帳表' : '各館報帳紀錄'}</span><h3>${isReviewer() ? '審核與請款狀態' : '館務報帳紀錄'}</h3></div>
                ${!isReviewer() ? `<div class="expense-ledger-actions"><button type="button" class="btn btn-outline helper-authorized-write" data-expense-create data-entry-type="income"><i class="ph ph-plus-circle"></i> 新增收入</button><button type="button" class="btn btn-primary helper-authorized-write" id="expense-create-btn" data-expense-create data-entry-type="expense" data-category="daily_supplies" data-funding="personal" data-fab="ph-camera-plus"><i class="ph ph-plus"></i> 新增支出</button></div>` : ''}
            </div>
            <div class="expense-building-filter" aria-label="選擇館別報表">
                <button class="${activeBuilding === 'all' ? 'active' : ''}" data-expense-building="all">全部館別</button>
                ${buildingOptions.map(building => `<button class="${activeBuilding === building.id ? 'active' : ''}" data-expense-building="${escapeAttr(building.id)}">${esc(building.name)}</button>`).join('')}
            </div>
            <div class="filter-tabs expense-filter-tabs">
                ${isReviewer() ? `<button class="filter-tab ${activeFilter === 'pending' ? 'active' : ''}" data-expense-filter="pending">待處理總覽 (${pendingCount})</button>` : ''}
                <button class="filter-tab ${activeFilter === 'review' ? 'active' : ''}" data-expense-filter="review">待審核 (${reviewCount})</button>
                <button class="filter-tab ${activeFilter === 'action' ? 'active' : ''}" data-expense-filter="action">已通過待處理 (${actionCount})</button>
                <button class="filter-tab ${activeFilter === 'completed' ? 'active' : ''}" data-expense-filter="completed">已完成 (${completedCount})</button>
                <button class="filter-tab ${activeFilter === 'rejected' ? 'active' : ''}" data-expense-filter="rejected">已退回 (${rejectedCount})</button>
                <button class="filter-tab ${activeFilter === 'all' ? 'active' : ''}" data-expense-filter="all">全部</button>
            </div>
            <div class="table-container expense-table-wrap">
                <table class="data-table expense-table">
                    <thead><tr><th>日期</th><th>館別／申請人</th><th>類別／付款</th><th>內容</th><th>金額</th><th>請款狀態</th><th>操作</th></tr></thead>
                    <tbody>${isLoading ? `<tr><td colspan="7"><div class="expense-empty"><i class="ph ph-circle-notch expense-spin"></i><strong>正在載入報帳…</strong></div></td></tr>` : claimsTableHtml(visible)}</tbody>
                </table>
            </div>
        </section>`;
}

export function renderExpenses() {
    return `<div id="expenses-page-root" class="expenses-page">${contentHtml()}</div>`;
}

function paint(scope) {
    const root = scope?.querySelector?.('#expenses-page-root') || document.querySelector('#expenses-page-root');
    if (!root) return;
    clearExpenseRangePicker(root);
    root.innerHTML = contentHtml();
    bindActions(root);
}

function clearExpenseRangePicker(root) {
    rangePickerCleanups.get(root)?.();
    rangePickerCleanups.delete(root);
}

async function loadClaims(scope) {
    const loadId = ++claimsLoadId;
    isLoading = true;
    loadError = '';
    paint(scope);
    try {
        const loaded = new Map();
        const pageSize = 500;
        for (let offset = 0; ; offset += pageSize) {
            const { data, error } = await supabase.from('expense_claims').select('*')
                .order('submitted_at', { ascending: false }).order('id', { ascending: false })
                .range(offset, offset + pageSize - 1);
            if (loadId !== claimsLoadId) return;
            if (error) throw error;
            const page = data || [];
            page.forEach(row => loaded.set(row.id, normalizeClaim(row)));
            if (page.length < pageSize) break;
        }
        claims = [...loaded.values()];
    } catch (error) {
        if (loadId !== claimsLoadId) return;
        loadError = error.message || '無法讀取報帳紀錄';
        claims = [];
    }
    isLoading = false;
    paint(scope);
}

async function uploadReceipt(file) {
    if (!file) return null;
    const allowed = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
    if (!allowed.has(file.type)) throw new Error('發票只支援 JPG、PNG、WebP 或 PDF');
    if (file.size > 10 * 1024 * 1024) throw new Error('發票檔案不能超過 10 MB');
    const ext = (file.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
    const key = `${currentSession.user.id}/${Date.now()}_${crypto.randomUUID()}.${ext}`;
    const { error } = await supabase.storage.from('expense-receipts').upload(key, file, {
        contentType: file.type,
        upsert: false
    });
    if (error) throw new Error(`發票上傳失敗：${error.message}`);
    return { path: key, name: file.name, mime: file.type };
}

function openClaimForm(prefill = {}) {
    if (prefill.type === 'income') {
        openIncomeForm();
        return;
    }
    const buildings = scopedBuildings();
    if (!buildings.length) {
        showToast('目前沒有可報帳的授權館別，請聯絡管理員', 'warning', 5000);
        return;
    }
    let receiptFile = null;
    let formRef = null;
    const title = prefill.funding === 'petty_cash' ? '新增零用金支出' : '新增館務支出';

    openFormModal({
        title,
        maxWidth: 620,
        fields: [
            { name: 'buildingId', label: '館別', type: 'select', required: true, span: 2, options: buildings.map(b => ({ value: b.id, label: b.name })), value: buildings[0].id },
            { name: 'expenseDate', label: '支出日期', type: 'date', required: true, span: 2, value: TODAY },
            { name: 'amount', label: '本次支出金額', type: 'number', required: true, span: 2, hint: '請輸入發票或收據上的實付總額' },
            { name: 'category', label: '主要支出項目', type: 'select', required: true, options: EXPENSE_CATEGORY_OPTIONS.map(value => ({ value, label: CATEGORY_META[value].label })), value: EXPENSE_CATEGORY_OPTIONS.includes(prefill.category) ? prefill.category : 'daily_supplies' },
            { name: 'fundingSource', label: '付款方式', type: 'select', required: true, options: FUNDING_OPTIONS.map(value => ({ value, label: FUNDING_META[value].label })), value: FUNDING_OPTIONS.includes(prefill.funding) ? prefill.funding : 'personal' },
            { name: 'merchant', label: '商家／購買處', type: 'text', span: 2, placeholder: '例：全聯、寶雅' },
            { name: 'description', label: '用途說明', type: 'textarea', required: true, span: 2, rows: 3, placeholder: '例：松山館公共區域垃圾袋 3 包' },
            { name: 'receiptUpload', type: 'placeholder', span: 2 }
        ],
        submitLabel: '新增支出',
        onFormMount: form => {
            formRef = form;
            enhanceAmountInput(form, { readbackLabel: '這筆送審金額' });
            const ph = form.querySelector('#ph-receiptUpload');
            if (!ph) return;
            ph.innerHTML = `
                <label class="expense-upload" for="expense-receipt-input">
                    <input id="expense-receipt-input" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" hidden>
                    <span class="expense-upload-icon"><i class="ph ph-camera-plus"></i></span>
                    <span><strong>上傳發票／收據</strong><small>可直接拍照，支援 JPG、PNG、WebP、PDF，上限 10 MB。發票要記得收好喔！</small></span>
                    <span class="expense-upload-state">選擇檔案</span>
                </label>`;
            const input = ph.querySelector('input');
            input.addEventListener('change', () => {
                receiptFile = input.files?.[0] || null;
                const state = ph.querySelector('.expense-upload-state');
                state.textContent = receiptFile ? receiptFile.name : '選擇檔案';
                ph.querySelector('.expense-upload')?.classList.toggle('has-file', !!receiptFile);
            });
        },
        onSubmit: async values => {
            if (!currentSession?.user) {
                showToast('登入狀態已過期，請重新登入', 'danger');
                return false;
            }
            if (!Number.isFinite(values.amount) || values.amount <= 0) {
                showToast('金額必須大於 0', 'danger');
                return false;
            }
            if (values.fundingSource === 'personal' && !receiptFile) {
                showToast('個人代墊報帳請上傳發票或收據', 'warning');
                formRef?.querySelector('#ph-receiptUpload')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                return false;
            }

            let uploaded = null;
            try {
                uploaded = await uploadReceipt(receiptFile);
                const payload = {
                    building_id: values.buildingId,
                    expense_date: values.expenseDate,
                    category: values.category,
                    funding_source: values.fundingSource,
                    amount: Math.round(values.amount),
                    merchant: values.merchant || null,
                    description: values.description || null,
                    receipt_path: uploaded?.path || null,
                    receipt_name: uploaded?.name || null,
                    receipt_mime: uploaded?.mime || null,
                    submitted_by: currentSession.user.id,
                    submitted_by_email: currentSession.user.email || ''
                };
                const { error } = await supabase.from('expense_claims').insert(payload);
                if (error) throw new Error(error.message);
                showToast('館務支出已新增', 'success', 4500);
                await loadClaims(document.querySelector('.view-section.active'));
            } catch (error) {
                if (uploaded?.path) await supabase.storage.from('expense-receipts').remove([uploaded.path]);
                showToast(`送出失敗：${error.message}`, 'danger', 7000);
                return false;
            }
        }
    });
}

function openIncomeForm() {
    const buildings = scopedBuildings();
    if (!buildings.length) {
        showToast('目前沒有可記帳的授權館別，請聯絡管理員', 'warning', 5000);
        return;
    }
    openFormModal({
        title: '新增零用金收入',
        maxWidth: 560,
        fields: [
            { name: 'buildingId', label: '館別', type: 'select', required: true, span: 2, options: buildings.map(b => ({ value: b.id, label: b.name })), value: buildings[0].id },
            { name: 'expenseDate', label: '收入日期', type: 'date', required: true, span: 2, value: TODAY },
            { name: 'amount', label: '本次收入金額', type: 'number', required: true, span: 2, hint: '收入新增後會直接增加該館零用金目前金額' },
            { name: 'merchant', label: '收入來源', type: 'select', required: true, span: 2, options: [
                { value: '烘衣機收入', label: '烘衣機收入' },
                { value: '其他收入', label: '其他收入' }
            ], value: '烘衣機收入' },
            { name: 'description', label: '備註', type: 'textarea', span: 2, rows: 3, placeholder: '例：9 月烘衣機現金收入' }
        ],
        submitLabel: '新增收入',
        onFormMount: form => enhanceAmountInput(form, { readbackLabel: '這筆零用金收入' }),
        onSubmit: async values => {
            if (!currentSession?.user) {
                showToast('登入狀態已過期，請重新登入', 'danger');
                return false;
            }
            if (!Number.isFinite(values.amount) || values.amount <= 0) {
                showToast('金額必須大於 0', 'danger');
                return false;
            }
            const { error } = await supabase.from('expense_claims').insert({
                building_id: values.buildingId,
                expense_date: values.expenseDate,
                category: 'petty_cash_income',
                funding_source: 'petty_cash',
                amount: Math.round(values.amount),
                merchant: values.merchant,
                description: values.description || null,
                submitted_by: currentSession.user.id,
                submitted_by_email: currentSession.user.email || ''
            });
            if (error) {
                showToast(`新增收入失敗：${error.message}`, 'danger', 7000);
                return false;
            }
            showToast('零用金收入已新增', 'success');
            await loadClaims(document.querySelector('.view-section.active'));
        }
    });
}

async function openReceipt(claim) {
    if (!claim?.receiptPath) return;
    const { data, error } = await supabase.storage.from('expense-receipts').createSignedUrl(claim.receiptPath, 300);
    if (error || !data?.signedUrl) {
        showToast(`開啟發票失敗：${error?.message || '無法取得連結'}`, 'danger');
        return;
    }
    window.open(data.signedUrl, '_blank', 'noopener');
}

function showClaimDetail(claim) {
    const status = expenseClaimStatusMeta(claim);
    const category = CATEGORY_META[claim.category] || CATEGORY_META.other;
    const funding = FUNDING_META[claim.fundingSource] || FUNDING_META.company;
    openDetailModal({
        title: `${isIncome(claim) ? '收入紀錄' : '報帳單'} ${claim.id.slice(0, 8).toUpperCase()}`,
        items: [
            { label: '狀態', value: `<span class="status-badge ${status.cls}">${status.label}</span>` },
            { label: '館別', value: esc(buildingName(claim.buildingId)) },
            { label: isIncome(claim) ? '收入日期' : '支出日期', value: esc(claim.expenseDate) },
            { label: '類別', value: esc(category.label) },
            { label: isIncome(claim) ? '歸入帳戶' : '付款方式', value: esc(funding.label) },
            { label: '金額', value: `<strong>${moneyAmount(claim.amount)}</strong>` },
            { label: isIncome(claim) ? '收入來源' : '商家', value: esc(claim.merchant || '—') },
            { label: '記錄人', value: esc(claim.submittedByName || '—') },
            claim.reviewedByEmail ? { label: '處理人', value: esc(claim.reviewedByEmail) } : null,
            claim.reviewedAt ? { label: '處理時間', value: esc(formatDateTime(claim.reviewedAt)) } : null
        ].filter(Boolean),
        extraHtml: `
            <div class="expense-detail-note"><span>用途說明</span><p>${esc(claim.description || '無備註')}</p></div>
            ${claim.reviewNote ? `<div class="expense-detail-note is-review"><span>審核備註</span><p>${esc(claim.reviewNote)}</p></div>` : ''}
            ${claim.receiptPath ? `<button type="button" class="btn btn-outline" data-detail-receipt style="width:100%; margin-top:1rem;"><i class="ph ph-file-image"></i> 開啟 ${esc(claim.receiptName || '發票／收據')}</button>` : ''}`,
        onMount: overlay => overlay.querySelector('[data-detail-receipt]')?.addEventListener('click', () => openReceipt(claim))
    });
}

function openReceiptMarkers(claim) {
    if (window.__currentRole !== 'owner') return;
    openModal({
        title: '單據處理',
        maxWidth: 460,
        bodyHtml: `
            <p class="expense-receipt-caption">${esc(buildingName(claim.buildingId))} · ${moneyAmount(claim.amount)}${claim.merchant ? ` · ${esc(claim.merchant)}` : ''}</p>
            <div class="expense-receipt-marker-list" data-expense-receipt-markers></div>`,
        footerHtml: '<button type="button" class="btn btn-outline" data-close-receipt-markers>關閉</button>',
        onMount(overlay, close) {
            const list = overlay.querySelector('[data-expense-receipt-markers]');
            let current = claim;
            let saving = false;
            const render = () => {
                list.innerHTML = RECEIPT_MARKERS.map(marker => {
                    const timestamp = current[marker.field];
                    return `<div class="expense-receipt-marker">
                        <div><strong>${marker.label}</strong><small class="expense-cell-sub">${timestamp ? esc(formatDateTime(timestamp)) : '尚未標記'}</small></div>
                        <button type="button" class="btn ${timestamp ? 'btn-outline' : 'btn-primary'} btn-xs" data-receipt-marker="${marker.key}" ${saving ? 'disabled' : ''}>${timestamp ? '取消標記' : `標記${marker.label}`}</button>
                    </div>`;
                }).join('');
            };
            overlay.querySelector('[data-close-receipt-markers]').addEventListener('click', close);
            list.addEventListener('click', async event => {
                const marker = RECEIPT_MARKERS.find(item => item.key === event.target.closest('[data-receipt-marker]')?.dataset.receiptMarker);
                if (!marker || saving || window.__currentRole !== 'owner') return;
                const marked = !current[marker.field];
                saving = true;
                render();
                try {
                    const { data, error } = await supabase.rpc('set_expense_receipt_marker', {
                        p_claim_id: claim.id,
                        p_marker: marker.key,
                        p_marked: marked
                    });
                    if (error) throw error;
                    const patch = {
                        receiptPrintedAt: data.receipt_printed_at,
                        receiptPaperReceivedAt: data.receipt_paper_received_at
                    };
                    current = { ...current, ...patch };
                    claims = claims.map(item => item.id === claim.id ? { ...item, ...patch } : item);
                    paint(document.querySelector('.view-section.active'));
                    showToast(marked ? `已加上「${marker.label}」標記` : `已取消「${marker.label}」標記`, 'success');
                } catch (error) {
                    showToast(`單據狀態更新失敗：${error.message}`, 'danger');
                } finally {
                    saving = false;
                    render();
                    if (overlay.isConnected) list.querySelector(`[data-receipt-marker="${marker.key}"]`)?.focus();
                }
            });
            render();
        }
    });
}

function saveClaimReview(claim, action, note = '') {
    return supabase.rpc('review_expense_claim', {
        p_claim_id: claim.id,
        p_action: action,
        p_note: note || null
    });
}

async function reviewClaim(claim, action, note = '') {
    const { error } = await saveClaimReview(claim, action, note);
    if (error) {
        showToast(`處理失敗：${error.message}`, 'danger', 7000);
        return false;
    }
    const messages = {
        approve: '審核通過，已移至待處理',
        pay: '已標示付款',
        rent_deduction: '已記錄為從房費扣除',
        confirm: isIncome(claim) ? '已確認收入' : '已確認零用金支出',
        reject: '已退回報帳'
    };
    showToast(messages[action], 'success');
    await loadClaims(document.querySelector('.view-section.active'));
    return true;
}

function startPayoutBatch(root, action) {
    const label = PAYOUT_ACTIONS[action];
    if (!label || payoutBatchRunning || window.__currentRole !== 'owner') return;
    const personId = payoutPerson;
    const group = () => groupExpensePayouts(claims, currentModeBuildingIdSet()).get(personId);
    const person = group();
    const selectedRows = person?.rows.filter(claim => payoutSelection.has(claim.id) && expenseReviewerActions(claim).includes(action)) || [];
    if (!selectedRows.length) return;
    const total = selectedRows.reduce((sum, claim) => sum + claim.amount, 0);
    let confirmOverlay;
    openConfirm({
        title: `批次標示${label}`,
        message: `將 <strong>${esc(person.name)}</strong> 的 ${selectedRows.length} 筆代墊（合計 <strong>${moneyAmount(total)}</strong>）標示為「${label}」？${action === 'rent_deduction' ? '<p class="text-sm text-muted mt-2">房費仍需另外調整，這裡會記錄請款的處理方式。</p>' : ''}`,
        confirmLabel: `確認標示${label}`,
        onMount(overlay) { confirmOverlay = overlay; },
        async onConfirm() {
            if (payoutBatchRunning) return false;
            if (!root.isConnected || window.__currentRole !== 'owner' || ownerSection !== 'payouts' || personId !== payoutPerson) return;
            const current = new Map(group()?.rows.map(claim => [claim.id, claim]));
            const changed = selectedRows.some(claim => {
                const latest = current.get(claim.id);
                return latest?.amount !== claim.amount || !expenseReviewerActions(latest).includes(action);
            });
            if (changed) {
                showToast('請款資料已更新，請重新確認勾選項目。', 'warning');
                paint(root.closest('.view-section'));
                return;
            }
            payoutBatchRunning = true;
            confirmOverlay.querySelectorAll('button').forEach(button => { button.disabled = true; });
            let succeeded = 0;
            let settledAmount = 0;
            const failures = [];
            try {
                for (const claim of selectedRows) {
                    try {
                        const { error } = await saveClaimReview(claim, action);
                        if (error) throw error;
                        payoutSelection.delete(claim.id);
                        succeeded++;
                        settledAmount += claim.amount;
                    } catch (error) {
                        failures.push(error.message || '連線或資料更新異常');
                    }
                }
            } finally {
                payoutBatchRunning = false;
            }
            const summary = `已標示「${label}」 ${succeeded} 筆（${moneyText(settledAmount)}）`;
            showToast(failures.length ? `${summary}，${failures.length} 筆未完成 · ${failures[0]}` : summary,
                failures.length ? 'warning' : 'success', failures.length ? 8000 : 3000);
            const activeRoot = document.querySelector('.view-section.active #expenses-page-root');
            if (activeRoot) await loadClaims(activeRoot.closest('.view-section'));
        }
    });
}

function bindPayoutActions(root) {
    root.querySelectorAll('[data-payout-person]').forEach(button => button.addEventListener('click', () => {
        payoutPerson = button.dataset.payoutPerson;
        showPayoutHistory = false;
        payoutSelection.clear();
        paint(root.closest('.view-section'));
        root.querySelector('[data-payout-back]')?.focus({ preventScroll: true });
    }));
    root.querySelector('[data-payout-back]')?.addEventListener('click', () => {
        const previous = payoutPerson;
        payoutPerson = null;
        payoutSelection.clear();
        paint(root.closest('.view-section'));
        const button = [...root.querySelectorAll('[data-payout-person]')].find(item => item.dataset.payoutPerson === previous);
        (button || root.querySelector('.reports-hub-tab[aria-selected="true"]'))?.focus({ preventScroll: true });
    });
    root.querySelector('[data-payout-history]')?.addEventListener('change', event => {
        showPayoutHistory = event.target.checked;
        paint(root.closest('.view-section'));
        root.querySelector('[data-payout-history]')?.focus({ preventScroll: true });
    });
    const all = root.querySelector('[data-payout-all]');
    if (!all) return;
    const checkboxes = [...root.querySelectorAll('[data-payout-claim]')];
    const amounts = new Map(claims.map(claim => [claim.id, claim.amount]));
    const buttons = root.querySelectorAll('[data-payout-action]');
    function updateSelection() {
        const selected = checkboxes.filter(box => box.checked);
        const total = selected.reduce((sum, box) => sum + amounts.get(box.dataset.payoutClaim), 0);
        root.querySelector('[data-payout-selection]').textContent = `已選 ${selected.length} 筆 · ${moneyText(total)}`;
        all.checked = selected.length > 0 && selected.length === checkboxes.length;
        all.indeterminate = selected.length > 0 && selected.length < checkboxes.length;
        all.disabled = !checkboxes.length;
        buttons.forEach(button => { button.disabled = !selected.length || payoutBatchRunning; });
    }
    function syncCheckbox(box) {
        if (box.checked) payoutSelection.add(box.dataset.payoutClaim);
        else payoutSelection.delete(box.dataset.payoutClaim);
    }
    all.addEventListener('change', () => {
        checkboxes.forEach(box => {
            box.checked = all.checked;
            syncCheckbox(box);
        });
        updateSelection();
    });
    checkboxes.forEach(box => box.addEventListener('change', () => {
        syncCheckbox(box);
        updateSelection();
    }));
    buttons.forEach(button => button.addEventListener('click', () => startPayoutBatch(root, button.dataset.payoutAction)));
    updateSelection();
}

function startReview(claim, action) {
    if (action === 'reject') {
        openFormModal({
            title: '退回報帳',
            maxWidth: 460,
            fields: [{ name: 'note', label: '退回原因', type: 'textarea', rows: 3, required: true, span: 2, placeholder: '例：請補上完整發票照片' }],
            submitLabel: '確認退回',
            onSubmit: async ({ note }) => (await reviewClaim(claim, 'reject', note)) || false
        });
        return;
    }
    const summary = `<strong>${esc(buildingName(claim.buildingId))} · ${moneyAmount(claim.amount)}</strong>`;
    const config = {
        approve: {
            title: '審核通過',
            message: `確認 ${summary} 的單據與金額正確，移至待處理？`,
            confirmLabel: '審核通過'
        },
        pay: {
            title: '標示已付款',
            message: `確認 ${summary} 已付款給申請人？`,
            confirmLabel: '標示已付款'
        },
        rent_deduction: {
            title: '從房費扣除',
            message: `確認 ${summary} 改由小幫手的房費扣除？<br><small style="color:var(--text-muted);">完成後，申請人會在請款狀態看到「從房費扣除」。</small>`,
            confirmLabel: '確認從房費扣除'
        },
        confirm: {
            title: isIncome(claim) ? '確認收入' : '確認零用金支出',
            message: isIncome(claim)
                ? `確認 ${summary} 的零用金收入已核對？`
                : `確認 ${summary} 已由該館零用金支出？`,
            confirmLabel: isIncome(claim) ? '確認收入' : '確認零用金支出'
        }
    }[action];
    if (!config) return;
    openConfirm({
        ...config,
        onConfirm: () => reviewClaim(claim, action)
    });
}

function startDelete(claim) {
    const label = `${buildingName(claim.buildingId)} · ${moneyAmount(claim.amount)}`;
    openConfirm({
        title: '第一次確認：刪除紀錄',
        message: `要刪除 <strong>${esc(label)}</strong> 嗎？<br><small style="color:var(--text-muted);">刪除後將不再列入各館報表。</small>`,
        confirmLabel: '繼續刪除',
        danger: true,
        onConfirm: () => openConfirm({
            title: '第二次確認：正式刪除',
            message: `請再次確認刪除這筆${isIncome(claim) ? '收入' : '報帳'}。此動作無法復原。`,
            confirmLabel: '正式刪除',
            danger: true,
            onConfirm: () => deleteClaim(claim)
        })
    });
}

async function deleteClaim(claim) {
    const { error } = await supabase.rpc('delete_expense_claim', { p_claim_id: claim.id });
    if (error) {
        showToast(`刪除失敗：${error.message}`, 'danger', 7000);
        return false;
    }
    if (claim.receiptPath) {
        const { error: receiptError } = await supabase.storage.from('expense-receipts').remove([claim.receiptPath]);
        if (receiptError) console.warn('Receipt cleanup failed:', receiptError.message);
    }
    showToast('館務報帳紀錄已刪除', 'success');
    await loadClaims(document.querySelector('.view-section.active'));
    return true;
}

function bindActions(root) {
    const disposePicker = initRangePicker(root, () => {
        reportLimit = reportPageSize;
        paint(root.closest('.view-section'));
    }, expenseRangeState, expenseRangePresets);
    if (disposePicker) rangePickerCleanups.set(root, disposePicker);
    root.querySelectorAll('.reports-hub-tabs [data-tab]').forEach(btn => btn.addEventListener('click', () => {
        if (ownerSection === btn.dataset.tab) return;
        if (ownerSection === 'payouts') payoutSelection.clear();
        ownerSection = btn.dataset.tab;
        paint(root.closest('.view-section'));
        root.querySelector('.reports-hub-tab[aria-selected="true"]')?.focus({ preventScroll: true });
    }));
    if (window.__currentRole === 'owner' && ownerSection === 'payouts') bindPayoutActions(root);
    root.querySelector('[data-expense-report-receipt]')?.addEventListener('change', event => {
        reportReceiptFilter = event.target.value;
        reportLimit = reportPageSize;
        paint(root.closest('.view-section'));
        root.querySelector('[data-expense-report-receipt]')?.focus({ preventScroll: true });
    });
    function selectReportBuilding(btn) {
        if (btn.getAttribute('aria-pressed') === 'true') return;
        reportBuilding = btn.dataset.buildingSub;
        reportLimit = reportPageSize;
        const scroll = root.querySelector('.bldg-subtab-row').scrollLeft;
        paint(root.closest('.view-section'));
        const tabs = root.querySelector('.bldg-subtab-row');
        if (!tabs) return;
        tabs.scrollLeft = scroll;
        const active = tabs.querySelector('[aria-pressed="true"]');
        active?.focus({ preventScroll: true });
        active?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    root.querySelectorAll('[data-building-sub]').forEach(btn => {
        btn.addEventListener('click', () => selectReportBuilding(btn));
        if (btn.tagName !== 'TR') return;
        btn.addEventListener('keydown', event => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            selectReportBuilding(btn);
        });
    });
    root.querySelector('[data-expense-report-more]')?.addEventListener('click', () => {
        reportLimit += reportPageSize;
        paint(root.closest('.view-section'));
    });
    root.querySelectorAll('[data-expense-create]').forEach(btn => btn.addEventListener('click', () => openClaimForm({
        type: btn.dataset.entryType,
        category: btn.dataset.category,
        funding: btn.dataset.funding
    })));
    root.querySelectorAll('[data-expense-filter]').forEach(btn => btn.addEventListener('click', () => {
        activeFilter = btn.dataset.expenseFilter;
        paint(root.closest('.view-section'));
    }));
    root.querySelectorAll('[data-expense-building]').forEach(btn => btn.addEventListener('click', () => {
        activeBuilding = btn.dataset.expenseBuilding;
        paint(root.closest('.view-section'));
    }));
    root.querySelector('[data-expense-retry]')?.addEventListener('click', () => loadClaims(root.closest('.view-section')));
    root.querySelectorAll('[data-expense-action]').forEach(btn => btn.addEventListener('click', () => {
        const claim = claims.find(c => c.id === btn.dataset.id);
        if (!claim) return;
        const action = btn.dataset.expenseAction;
        if (action === 'receipt') openReceipt(claim);
        if (action === 'receipt-markers') openReceiptMarkers(claim);
        if (action === 'detail') showClaimDetail(claim);
        if (['approve', 'pay', 'rent_deduction', 'confirm', 'reject'].includes(action)) startReview(claim, action);
        if (action === 'delete') startDelete(claim);
    }));
}

function subscribeToClaims(scope) {
    if (realtimeChannel) supabase.removeChannel(realtimeChannel);
    realtimeChannel = supabase.channel('expense-claims-page')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'expense_claims' }, () => {
            if (scope.isConnected && !payoutBatchRunning) void loadClaims(scope);
        })
        .subscribe();
}

export function initExpensesActions(scope) {
    const root = scope.querySelector('#expenses-page-root');
    let disposed = false;
    void (async () => {
        const session = await getSession();
        if (disposed) return;
        currentSession = session;
        await loadClaims(scope);
        if (disposed) return;
        subscribeToClaims(scope);
        const prefill = consumeExpensePrefill();
        if (prefill) requestAnimationFrame(() => { if (!disposed) openClaimForm(prefill); });
    })();
    return () => {
        disposed = true;
        claimsLoadId++;
        clearExpenseRangePicker(root);
        if (realtimeChannel) {
            supabase.removeChannel(realtimeChannel);
            realtimeChannel = null;
        }
    };
}
