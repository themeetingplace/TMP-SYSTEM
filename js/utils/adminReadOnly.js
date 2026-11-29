import { escapeHtml } from './escape.js';

export const ADMIN_DEFAULT_VIEW = 'properties';
export const ADMIN_VIEWS = new Set([
    'properties', 'occupancy', 'contracts', 'finance', 'unsettled',
    'maintenance', 'tenants', 'reports'
]);

export function isReadOnlyAdmin() {
    return typeof window !== 'undefined' && window.__currentRole === 'admin';
}

const selectionByMode = new Map();

export function adminBuildingFilter(mode) {
    return isReadOnlyAdmin() ? selectionByMode.get(mode) || '' : '';
}

export function setAdminBuildingFilter(mode, buildingId) {
    selectionByMode.set(mode, buildingId || '');
}

export function renderAdminBuildingFilter(mode, buildings) {
    const selected = adminBuildingFilter(mode);
    const options = buildings.map(b => `<option value="${escapeHtml(b.id)}"${b.id === selected ? ' selected' : ''}>${escapeHtml(b.name)}</option>`);
    return `
        <div class="card admin-view-scope">
            <label for="admin-building-filter">館別</label>
            <select id="admin-building-filter" class="form-input">
                <option value="">${buildings.length ? '全部授權館別' : '尚未授權館別'}</option>
                ${options.join('')}
            </select>
            <span class="status-badge info"><i class="ph ph-eye" aria-hidden="true"></i> 唯讀</span>
        </div>`;
}
