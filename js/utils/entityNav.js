// 統一的「打開某個實體 detail」入口 (UIUX #2 全域搜尋 + dashboard 待辦直達)
//
// 用法:
//   openEntity('contract', 'C012');   // → 跳合約管理頁 + 打開 C012 詳情 modal
//   openEntity('tenant',  'T003');    // → 跳租客清單 + 打開 T003 詳情 modal
//   openEntity('property','P040');
//   openEntity('maintenance','M005');
//   openEntity('invoice', 'INV-034');  // → 切至該筆的入帳月份並打開明細
//
// 同頁時不重複導頁，直接呼叫 detail 函式 (省一次 re-render)

import { showContractDetails } from '../views/contracts.js';
import { showTenantDetails } from '../views/tenants.js';
import { showPropertyDetails } from '../views/properties.js';
import { showMaintenanceDetails } from '../views/maintenance.js';
import { showInvoiceDetails } from '../views/finance.js';
import { financeState } from '../views/finance-state.js';
import { invoiceMonth, isPreCutoff, isRecordedInvoice, mockData } from '../data.js';
import { canHelperView, isHelper } from './helperAccess.js';
import { filterInvoicesByMode } from './modeFilter.js';
import { refreshView } from './ui.js';

const TYPE_TO_HASH = {
    property:    'properties',
    tenant:      'tenants',
    contract:    'contracts',
    invoice:     'finance',
    maintenance: 'maintenance',
};
const HELPER_ENTITY_VIEW = { property: 'occupancy', tenant: 'tenants', contract: 'contracts', invoice: 'unsettled', maintenance: 'maintenance' };

export async function openEntity(type, id) {
    if (!id || !TYPE_TO_HASH[type] || !canHelperView(HELPER_ENTITY_VIEW[type])) return;
    let targetHash = TYPE_TO_HASH[type];
    let selectedMonthChanged = false;
    if (type === 'invoice') {
        const invoice = mockData.invoices.find(row => row.id === id);
        if (!invoice || !filterInvoicesByMode([invoice]).length || (isHelper() && invoice.direction !== 'in')) return;
        if (isHelper() || !isRecordedInvoice(invoice) || isPreCutoff(invoice)) {
            targetHash = 'unsettled';
        } else {
            const month = invoiceMonth(invoice);
            if (month && financeState.viewMonth !== month) {
                financeState.viewMonth = month;
                selectedMonthChanged = true;
            }
        }
    }
    const currentHash = (window.location.hash.replace(/^#/, '') || 'dashboard');

    // 路由先完成渲染，再開啟與列表篩選無關的明細。
    if (currentHash !== targetHash) {
        await new Promise(resolve => {
            window.addEventListener('hashchange', resolve, { once: true });
            window.location.hash = targetHash;
        });
        if (window.location.hash !== `#${targetHash}`) return;
    } else if (selectedMonthChanged) {
        refreshView();
    }

    try {
        switch (type) {
            case 'property':    showPropertyDetails(id); break;
            case 'tenant':      showTenantDetails(id); break;
            case 'contract':    showContractDetails(id); break;
            case 'maintenance': showMaintenanceDetails(id); break;
            case 'invoice':     showInvoiceDetails(id); break;
            default: break;
        }
    } catch (e) {
        console.error('[openEntity]', type, id, e);
    }
}

// 從住房一覽的合約詳情直達「合約管理」對應列。
// 與 openEntity('contract') 不同：這裡不再打開詳情 modal，而是清除舊篩選、
// 搜尋合約編號並高亮該列，讓「LINE 寄合約」等列表操作可以直接使用。
export async function focusContractInManagement(id) {
    if (!id || !canHelperView('contracts')) return;
    const currentHash = window.location.hash.replace(/^#/, '').split('/')[0] || 'dashboard';
    if (currentHash !== 'contracts') {
        window.location.hash = 'contracts';
        await new Promise(resolve => setTimeout(resolve, 180));
    }

    const scope = document.querySelector('.view-section.active');
    if (!scope) return;

    // 先清除館別／狀態／續租意願等既有篩選，避免目標列被篩掉。
    scope.querySelectorAll('[data-filter-value="all"]').forEach(btn => {
        if (!btn.classList.contains('active')) btn.click();
    });

    const searchInput = scope.querySelector('.card .search-bar input');
    if (searchInput) {
        searchInput.value = id;
        searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    }

    requestAnimationFrame(() => {
        const rows = Array.from(scope.querySelectorAll(`tr[data-row-id="${CSS.escape(id)}"]`));
        const row = rows.find(candidate => getComputedStyle(candidate).display !== 'none') || rows[0];
        if (!row) return;
        row.scrollIntoView({ behavior: 'smooth', block: 'center' });
        row.classList.remove('row-flash');
        requestAnimationFrame(() => row.classList.add('row-flash'));
        setTimeout(() => row.classList.remove('row-flash'), 2400);
    });
}

// 暴露給 dashboard / topbar 用 (避免重複 import)
window.openEntity = openEntity;
window.focusContractInManagement = focusContractInManagement;
