export function isExpenseIncome(claim) {
    return claim?.category === 'petty_cash_income';
}

function completedMethod(claim) {
    if (claim?.settlementMethod) return claim.settlementMethod;
    if (isExpenseIncome(claim)) return 'income_confirmed';
    if (claim?.fundingSource === 'petty_cash') return 'petty_cash';
    return 'paid';
}

export function expenseClaimStatusMeta(claim) {
    if (claim?.status === 'submitted') return { stage: 'review', label: '待審核', cls: 'warning', icon: 'ph-magnifying-glass' };
    if (claim?.status === 'approved') return { stage: 'action', label: '待處理', cls: 'info', icon: 'ph-clock-countdown' };
    if (claim?.status === 'rejected') return { stage: 'rejected', label: '已退回', cls: 'danger', icon: 'ph-arrow-u-up-left' };

    const method = completedMethod(claim);
    const completed = {
        rent_deduction:  { label: '從房費扣除', icon: 'ph-house-line' },
        petty_cash:      { label: '零用金已支出', icon: 'ph-coins' },
        income_confirmed:{ label: '收入已確認', icon: 'ph-money' },
        paid:            { label: '已付款', icon: 'ph-check-circle' }
    }[method] || { label: '已完成', icon: 'ph-check-circle' };
    return { stage: 'completed', label: completed.label, cls: 'success', icon: completed.icon, method };
}

export function expenseReviewerActions(claim) {
    if (claim?.status === 'submitted') return ['approve', 'reject'];
    if (claim?.status !== 'approved') return [];
    if (isExpenseIncome(claim)) return ['confirm', 'reject'];
    if (claim?.fundingSource === 'petty_cash') return ['confirm', 'reject'];
    if (claim?.fundingSource === 'personal') return ['pay', 'rent_deduction', 'reject'];
    return ['pay', 'reject'];
}

export function expenseClaimMatchesFilter(claim, filter) {
    if (filter === 'all') return true;
    const stage = expenseClaimStatusMeta(claim).stage;
    if (filter === 'pending') return stage === 'review' || stage === 'action';
    return stage === filter;
}

export function groupExpensePayouts(claims, buildingIds) {
    const groups = new Map();
    for (const claim of claims) {
        if (!buildingIds.has(claim.buildingId) || claim.fundingSource !== 'personal' || isExpenseIncome(claim)) continue;
        let group = groups.get(claim.submittedBy);
        if (!group) {
            group = {
                id: claim.submittedBy,
                name: claim.submittedByName || claim.submittedByEmail || '未填姓名',
                email: claim.submittedByEmail,
                awaitingReview: 0,
                readyToSettle: 0,
                rows: []
            };
            groups.set(group.id, group);
        }
        if (claim.status === 'submitted') group.awaitingReview += claim.amount;
        if (claim.status === 'approved') group.readyToSettle += claim.amount;
        group.rows.push(claim);
    }
    return groups;
}

function summarizeExpenseReport(rows) {
    const summary = { expenses: 0, outstandingPersonal: 0, pettySpent: 0, pettyIncome: 0 };
    for (const claim of rows) {
        if (claim.status === 'rejected') continue;
        if (isExpenseIncome(claim)) {
            summary.pettyIncome += claim.amount;
            continue;
        }
        summary.expenses += claim.amount;
        if (claim.fundingSource === 'petty_cash') summary.pettySpent += claim.amount;
        if (claim.fundingSource === 'personal' && ['submitted', 'approved'].includes(claim.status)) {
            summary.outstandingPersonal += claim.amount;
        }
    }
    return summary;
}

export function buildExpenseBuildingReport(claims, buildingIds, range) {
    const byBuilding = new Map(buildingIds.map(id => [id, []]));
    const rows = claims.filter(claim => byBuilding.has(claim.buildingId) && (
        !range || (claim.expenseDate >= range.start && claim.expenseDate <= range.end)
    )).sort((a, b) => (b.expenseDate || '').localeCompare(a.expenseDate || ''));
    for (const claim of rows) byBuilding.get(claim.buildingId).push(claim);
    return {
        all: { rows, summary: summarizeExpenseReport(rows) },
        byBuilding: new Map([...byBuilding].map(([id, buildingRows]) => [
            id, { rows: buildingRows, summary: summarizeExpenseReport(buildingRows) }
        ]))
    };
}
