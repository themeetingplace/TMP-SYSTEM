import assert from 'node:assert/strict';
import {
    buildExpenseBuildingReport,
    expenseClaimMatchesFilter,
    expenseClaimStatusMeta,
    expenseReviewerActions,
    groupExpensePayouts
} from '../js/utils/expenseClaimWorkflow.js';

const personalSubmitted = { status: 'submitted', category: 'energy', fundingSource: 'personal' };
assert.equal(expenseClaimStatusMeta(personalSubmitted).label, '待審核');
assert.deepEqual(expenseReviewerActions(personalSubmitted), ['approve', 'reject']);

const personalApproved = { status: 'approved', category: 'daily_supplies', fundingSource: 'personal' };
assert.equal(expenseClaimStatusMeta(personalApproved).label, '待處理');
assert.deepEqual(expenseReviewerActions(personalApproved), ['pay', 'rent_deduction', 'reject']);

const pettyApproved = { status: 'approved', category: 'daily_supplies', fundingSource: 'petty_cash' };
assert.deepEqual(expenseReviewerActions(pettyApproved), ['confirm', 'reject']);

const incomeApproved = { status: 'approved', category: 'petty_cash_income', fundingSource: 'petty_cash' };
assert.deepEqual(expenseReviewerActions(incomeApproved), ['confirm', 'reject']);

assert.equal(expenseClaimStatusMeta({ ...personalApproved, status: 'reimbursed', settlementMethod: 'rent_deduction' }).label, '從房費扣除');
assert.equal(expenseClaimStatusMeta({ ...pettyApproved, status: 'reimbursed', settlementMethod: 'petty_cash' }).label, '零用金已支出');
assert.equal(expenseClaimStatusMeta({ ...incomeApproved, status: 'reimbursed', settlementMethod: 'income_confirmed' }).label, '收入已確認');
assert.equal(expenseClaimMatchesFilter(personalSubmitted, 'review'), true);
assert.equal(expenseClaimMatchesFilter(personalApproved, 'action'), true);
assert.equal(expenseClaimMatchesFilter(personalSubmitted, 'pending'), true);
assert.equal(expenseClaimMatchesFilter(personalApproved, 'pending'), true);
assert.equal(expenseClaimMatchesFilter({ ...personalApproved, status: 'reimbursed' }, 'completed'), true);

const report = buildExpenseBuildingReport([
    { ...personalSubmitted, id: 'pending', buildingId: 'A', amount: 800, expenseDate: '2026-12-10', submittedAt: '2027-01-01' },
    { ...personalApproved, id: 'rejected', buildingId: 'A', status: 'rejected', amount: 900, expenseDate: '2026-12-12' },
    { ...personalApproved, id: 'deducted', buildingId: 'A', status: 'reimbursed', settlementMethod: 'rent_deduction', amount: 300, expenseDate: '2026-12-01' },
    { ...pettyApproved, id: 'petty', buildingId: 'B', amount: 100, expenseDate: '2026-12-11' },
    { ...incomeApproved, id: 'income', buildingId: 'B', amount: 500, expenseDate: '2026-12-11' },
    { ...personalSubmitted, id: 'old', buildingId: 'B', amount: 250, expenseDate: '2026-11-15' },
    { ...personalSubmitted, id: 'other-mode', buildingId: 'C', amount: 9999, expenseDate: '2026-12-13' }
], ['A', 'B', 'D'], { start: '2026-12-01', end: '2026-12-12' });
assert.deepEqual(report.all.rows.map(row => row.id), ['rejected', 'petty', 'income', 'pending', 'deducted']);
assert.deepEqual(report.all.summary, { expenses: 1200, outstandingPersonal: 800, pettySpent: 100, pettyIncome: 500 });
assert.deepEqual(report.byBuilding.get('A').summary, { expenses: 1100, outstandingPersonal: 800, pettySpent: 0, pettyIncome: 0 });
assert.deepEqual(report.byBuilding.get('B').rows.map(row => row.id), ['petty', 'income']);
assert.deepEqual(report.byBuilding.get('D').rows, []);
assert.equal(report.byBuilding.has('C'), false);
assert.equal(buildExpenseBuildingReport([{ ...personalSubmitted, buildingId: 'A', amount: 10 }], ['A']).all.summary.expenses, 10);

const firstHelper = { submittedBy: 'helper-1', submittedByName: '同名小幫手', submittedByEmail: 'one@example.test' };
const secondHelper = { ...firstHelper, submittedBy: 'helper-2', submittedByEmail: 'two@example.test' };
const payouts = groupExpensePayouts([
    { ...firstHelper, ...personalApproved, id: 'first-approved', buildingId: 'A', amount: 120 },
    { ...firstHelper, ...personalSubmitted, id: 'second-building', buildingId: 'B', amount: 55 },
    { ...firstHelper, ...personalApproved, id: 'deducted', buildingId: 'A', status: 'reimbursed', amount: 30 },
    { ...firstHelper, ...personalApproved, id: 'rejected', buildingId: 'A', status: 'rejected', amount: 70 },
    { ...firstHelper, ...pettyApproved, id: 'petty', buildingId: 'A', amount: 90 },
    { ...firstHelper, ...incomeApproved, id: 'income', buildingId: 'B', fundingSource: 'personal', amount: 110 },
    { ...firstHelper, ...personalApproved, id: 'other-mode', buildingId: 'C', amount: 200 },
    { ...secondHelper, ...personalApproved, id: 'other-person', buildingId: 'A', amount: 800 }
], new Set(['A', 'B']));
assert.deepEqual([...payouts.keys()], ['helper-1', 'helper-2']);
assert.equal(payouts.get('helper-1').readyToSettle, 120);
assert.equal(payouts.get('helper-1').awaitingReview, 55);
assert.deepEqual(payouts.get('helper-1').rows.map(row => row.id), ['first-approved', 'second-building', 'deducted', 'rejected']);
assert.equal(payouts.get('helper-2').readyToSettle, 800);

console.log('expense claim workflow regression checks passed');
