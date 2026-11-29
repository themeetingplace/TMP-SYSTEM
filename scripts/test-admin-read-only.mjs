import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Load the real renderers with an inert Supabase client and synthetic fixtures.
const hooks = registerHooks({
    resolve(specifier, context, next) {
        if (specifier.startsWith('https://cdn.jsdelivr.net/npm/@supabase/')) {
            return {
                url: 'data:text/javascript,export const createClient=()=>({auth:{onAuthStateChange(){}}})',
                shortCircuit: true
            };
        }
        return next(specifier, context);
    }
});
globalThis.location = { hostname: 'test', hash: '' };
globalThis.window = Object.assign(new EventTarget(), { __currentRole: 'admin', __adminBuildings: ['B1', 'B2', 'M1'], innerWidth: 1200, location });
globalThis.document = { querySelector: () => null, getElementById: () => null, addEventListener() {}, body: { dataset: {} } };
const storage = new Map();
globalThis.localStorage = {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: key => storage.delete(key)
};

const { mockData } = await import('../js/data.js');
const { ADMIN_VIEWS, renderAdminBuildingFilter, setAdminBuildingFilter } = await import('../js/utils/adminReadOnly.js');
const { getMode, setMode } = await import('../js/utils/appMode.js');
const { currentModeBuildingIdSet, filterInvoicesByMode } = await import('../js/utils/modeFilter.js');
const { renderPropertiesHub } = await import('../js/views/properties-hub.js');
const { renderContracts } = await import('../js/views/contracts.js');
const { renderFinance } = await import('../js/views/finance.js');
const { renderUnsettled } = await import('../js/views/unsettled.js');
const { renderMaintenance } = await import('../js/views/maintenance.js');
const { renderTenants } = await import('../js/views/tenants.js');
const { renderReports } = await import('../js/views/reports.js');
const { reportState } = await import('../js/views/report-state.js');
const { financeState } = await import('../js/views/finance-state.js');
hooks.deregister();

assert.deepEqual([...ADMIN_VIEWS], ['properties', 'occupancy', 'contracts', 'finance', 'unsettled', 'maintenance', 'tenants', 'reports']);
const fixtures = [['B1', 'A', 'cohousing'], ['B2', 'B', 'cohousing'], ['M1', 'C', 'managed'], ['M2', 'D', 'managed']];
mockData.buildings = fixtures.map(([id, suffix, mode]) => ({ id, name: `TestHall${suffix}`, mode, status: 'active' }));
mockData.properties = fixtures.map(([buildingId, suffix]) => ({
    id: `P-${suffix}`, buildingId, name: `Bed${suffix}`, roomNumber: 1, bedLetter: 'A', rent: 8000
}));
mockData.contracts = fixtures.map(([buildingId, suffix, mode]) => ({
    id: `C-${suffix}`, propertyId: `P-${suffix}`, buildingId, propertyName: `Bed${suffix}`, tenant: `Tenant${suffix}`,
    renewalState: 'active', contractType: mode === 'managed' ? 'managed-tenant' : 'cohousing',
    startDate: '2026-01-01', endDate: '2027-01-01', amount: 8000, status: '已簽署'
}));
mockData.tenants = fixtures.map(([, suffix]) => ({ id: `T-${suffix}`, name: `Tenant${suffix}`,
    currentProperty: `Bed${suffix}`, status: '居住中' }));
mockData.maintenances = fixtures.map(([buildingId, suffix]) => ({ id: `M-${suffix}`, buildingId,
    propertyName: `Bed${suffix}`, title: `Repair${suffix}`, status: '待處理' }));
mockData.invoices = fixtures.flatMap(([buildingId, suffix]) => [
    { id: `Paid${suffix}`, buildingId, contractId: `C-${suffix}`, tenant: `Tenant${suffix}`, propertyName: `Bed${suffix}`, direction: 'in', type: '房租', dueDate: '2026-11-01', paidDate: '2026-11-01', amount: 8000, paidAmount: 8000, status: '已收' },
    { id: `Due${suffix}`, buildingId, contractId: `C-${suffix}`, tenant: `Tenant${suffix}`, propertyName: `Bed${suffix}`, direction: 'in', type: '房租', dueDate: '2026-11-27', amount: 8000, paidAmount: 0, status: '欠繳' }
]);
mockData.invoices[0].buildingId = null; // 舊帳單透過合約歸館。
mockData.invoices.push({ id: 'UNCLASSIFIED', direction: 'in', amount: 500, paidAmount: 0, dueDate: '2026-11-09' });
financeState.viewMonth = '2026-11';
reportState.viewRange = { start: '2026-11-01', end: '2026-11-30', preset: 'custom' };
reportState.yearlyYear = 2026;

for (const [mode, id, kept, excluded] of [['cohousing', 'B1', 'A', 'B'], ['cohousing', 'B2', 'B', 'A']]) {
    setAdminBuildingFilter(mode, id);
    assert.deepEqual([...currentModeBuildingIdSet()], [id]);
    assert.match(renderAdminBuildingFilter(mode, mockData.buildings), new RegExp(`value="${id}" selected`));
    const assertFiltered = (label, html, marker) => {
        assert.ok(html.includes(marker + kept), `${mode}: ${label} missing ${marker + kept}`);
        assert.ok(!html.includes(marker + excluded), `${mode}: ${label} includes ${marker + excluded}`);
    };
    for (const [tab, marker] of [['occupancy', 'TestHall'], ['properties', 'Bed'], ['houses', 'TestHall']]) {
        localStorage.setItem('pms-properties-hub-tab', tab);
        assertFiltered(tab, renderPropertiesHub(), marker);
    }
    assertFiltered('合約管理', renderContracts(), 'Tenant');
    assertFiltered('總收支表', renderFinance(), 'Paid');
    assertFiltered('房租查帳', renderUnsettled(), 'Due');
    assertFiltered('維修管理', renderMaintenance(), 'Bed');
    assertFiltered('租客清單', renderTenants(), 'Tenant');
    assert.deepEqual(filterInvoicesByMode(mockData.invoices).map(i => i.id), [`Paid${kept}`, `Due${kept}`]);
    for (const tab of ['buildings', 'analysis', 'yearly']) {
        reportState.activeTab = tab;
        const html = renderReports();
        assert.ok(html.length > 500, `${mode}: empty report ${tab}`);
        assert.ok(!html.includes(`TestHall${excluded}`), `${mode}: report ${tab} includes a different building`);
    }
}
assert.equal(setMode('managed'), false, 'Admin 不可切換成代管');
assert.equal(getMode(), 'cohousing');
assert.equal(currentModeBuildingIdSet('managed').size, 0);
setAdminBuildingFilter('cohousing', '');
assert.deepEqual([...currentModeBuildingIdSet()], ['B1', 'B2']);
window.__adminBuildings = ['B2', 'M1'];
assert.deepEqual([...currentModeBuildingIdSet()], ['B2'], '只顯示 Owner 授權且屬於共居的館');
assert.ok(!renderUnsettled().includes('DueA'));
window.__adminBuildings = [];
assert.equal(currentModeBuildingIdSet().size, 0, '未授權館別時不得查看資料');
assert.ok(!renderUnsettled().includes('DueB'));
window.__currentRole = 'owner';
setAdminBuildingFilter('cohousing', 'B1');
assert.deepEqual([...currentModeBuildingIdSet()], ['B1', 'B2'], 'Owner 不套用 Admin 館別選擇');
assert.equal(setMode('managed'), true, 'Owner 仍可切換代管');
assert.equal(getMode(), 'managed');
console.log('Admin read-only views checked for Owner-approved cohousing access');
