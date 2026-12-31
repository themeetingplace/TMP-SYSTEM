import { escapeAttr, escapeHtml } from './escape.js';
import { renderRangePicker } from './dateRangePicker.js';

export function renderReportTabs(tabs, active, label) {
    return `
        <div class="reports-hub-tabs" role="tablist" aria-label="${escapeAttr(label)}">
            ${tabs.map(tab => `
                <button type="button" class="reports-hub-tab ${tab.key === active ? 'is-active' : ''}" data-tab="${escapeAttr(tab.key)}" role="tab" aria-selected="${tab.key === active}">
                    <i class="ph ${tab.icon}" aria-hidden="true"></i> ${escapeHtml(tab.label)}
                </button>
            `).join('')}
        </div>
    `;
}

export function renderReportRangePicker(state, presets) {
    return `<div class="mb-4">${renderRangePicker(state, presets)}</div>`;
}

export function renderReportBuildingTabs(buildings, active = 'all') {
    return `
        <div class="bldg-subtab-row" role="group" aria-label="報表館別">
            <button type="button" class="bldg-subtab ${active === 'all' ? 'is-active' : ''}" data-building-sub="all" aria-pressed="${active === 'all'}">
                <i class="ph ph-stack" aria-hidden="true"></i> 全館合計
            </button>
            ${buildings.map(building => `
                <button type="button" class="bldg-subtab ${active === building.id ? 'is-active' : ''}" data-building-sub="${escapeAttr(building.id)}" aria-pressed="${active === building.id}">
                    ${escapeHtml(building.name)}
                </button>
            `).join('')}
        </div>
    `;
}

export function renderReportBuildingHeading(name, actions = '') {
    return `
        <div class="bldg-hero">
            <div class="bldg-hero-info"><h2>${escapeHtml(name)}</h2></div>
            ${actions}
        </div>
    `;
}

export function renderReportStatTiles(metrics) {
    return `
        <div class="stat-tile-grid">
            ${metrics.map(({ label, icon, value, color, caption }) => `
                <div class="stat-tile">
                    <div class="stat-tile-label"><i class="ph ${icon}" aria-hidden="true"></i> ${label}</div>
                    <div class="stat-tile-value"${color ? ` style="color: ${color};"` : ''}>${value}</div>
                    ${caption ? `<div class="stat-tile-sub">${caption}</div>` : ''}
                </div>
            `).join('')}
        </div>
    `;
}

export function renderReportTableCard({ title, icon = 'ph-table', table, status = '', controls = '', footer = '' }) {
    return `
        <div class="report-chart-card">
            <div class="report-chart-title">
                <span><i class="ph ${icon}" aria-hidden="true"></i> ${escapeHtml(title)}</span>
                ${status}
            </div>
            ${controls}
            <div style="overflow-x: auto;">${table}</div>
            ${footer}
        </div>
    `;
}
