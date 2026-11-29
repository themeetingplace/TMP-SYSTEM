import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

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
globalThis.window = Object.assign(new EventTarget(), { __currentRole: 'owner', location });
globalThis.document = { querySelector: () => null, getElementById: () => null, addEventListener() {} };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

const { mockData, store, invoiceActualAmount, isRecordedInvoice, isSettled, isUnsettled } = await import('../js/data.js');
const { renderFinance } = await import('../js/views/finance.js');
const { buildFinanceReportHtml } = await import('../js/views/finance-export.js');
const { renderUnsettled } = await import('../js/views/unsettled.js');
const { financeState } = await import('../js/views/finance-state.js');
const { renderReports } = await import('../js/views/reports.js');
const { reportState } = await import('../js/views/report-state.js');
hooks.deregister();

const buildingId = 'B-TEST';
const propertyName = '測試館 R1-A';
mockData.buildings = [{ id: buildingId, name: '測試館', mode: 'cohousing', status: 'active' }];
mockData.properties = [{ id: 'P-TEST', name: propertyName, buildingId }];
mockData.contracts = [{
    id: 'C101', buildingId, propertyName, tenant: '測試租客', amount: 22500, termMonths: 1,
    startDate: '2026-11-06', endDate: '2026-12-06', renewalState: 'active'
}];
mockData.invoices = [
    { id: 'INV-101', contractId: 'C101', buildingId, propertyName, tenant: '測試租客', direction: 'in',
        type: '房租', amount: 22500, paidAmount: 22500, paidDate: '2026-10-29', dueDate: '2026-11-06', status: '已繳清' },
    { id: 'INV-102', buildingId, direction: 'in', type: '房租', tenant: '其他待收租客',
        amount: 9000, paidAmount: 0, dueDate: '2026-10-15', status: '欠繳' }
];
financeState.viewMonth = '2026-10';
assert.match(renderFinance(), /data-row-id="INV-101"/);

// Normal contract-to-invoice cascade: an increased total reopens the balance.
store.updateContract('C101', { amount: 23000 });
const invoice = mockData.invoices.find(i => i.id === 'INV-101');
assert.equal(mockData.invoices.length, 2);
assert.equal(invoice.amount, 23000);
assert.equal(invoice.paidAmount, 22500);
assert.equal(invoice.paidDate, '2026-10-29');
assert.equal(invoice.status, '部分繳款');
assert.equal(isRecordedInvoice(invoice), true);
assert.equal(isSettled(invoice), false);
assert.equal(isUnsettled(invoice), true);

const ledger = renderFinance();
assert.match(ledger, /data-row-id="INV-101"/);
assert.match(ledger, /\+\$22,500/);
assert.match(ledger, /部分已收/);
assert.doesNotMatch(ledger, /data-row-id="INV-102"|\+\$23,000/);
const pdf = buildFinanceReportHtml('2026-10');
assert.match(pdf, /\+\$22,500/);
assert.match(pdf, /2026-10-29/);
assert.doesNotMatch(pdf, /其他待收租客/);

financeState.viewMonth = '2026-11';
assert.doesNotMatch(renderFinance(), /data-row-id="INV-101"/);
const unsettled = renderUnsettled();
assert.match(unsettled, /23,000/);
assert.match(unsettled, /22,500/);
assert.match(unsettled, /差 \$500(?:\D|$)/);

reportState.activeTab = 'analysis';
reportState.viewRange = { start: '2026-10-01', end: '2026-10-31', preset: 'custom' };
assert.match(renderReports(), /\$22,500/);

// Explicit zero, and old settled invoices with no paidAmount.
assert.equal(invoiceActualAmount({ direction: 'in', amount: 1000, discount: 1000, paidAmount: 0 }), 0);
assert.equal(invoiceActualAmount({ direction: 'out', amount: 800, status: '已付' }), 800);
assert.equal(invoiceActualAmount({ direction: 'in', amount: 9000, status: '欠繳' }), 0);
assert.equal(invoiceActualAmount({ direction: 'out', amount: 3000, paidAmount: 1200 }), 1200);
console.log('Partial payments stay in the original ledger month when contract totals change');
