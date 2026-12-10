const UNKNOWN_BUILDING = '__unknown_building__';

export function buildReturnedContractRows(submissions, contracts, { buildings = [], properties = [] } = {}) {
    const contractById = new Map(contracts.map(contract => [contract.id, contract]));
    const buildingById = new Map(buildings.map((building, order) => [building.id, { ...building, order }]));
    const propertyById = new Map(properties.map(property => [property.id, property]));
    const buildingIdsByPropertyName = new Map();
    for (const { name, buildingId } of properties) {
        if (!name || !buildingId) continue;
        if (!buildingIdsByPropertyName.has(name)) buildingIdsByPropertyName.set(name, new Set());
        buildingIdsByPropertyName.get(name).add(buildingId);
    }

    function location(contract) {
        const linked = propertyById.get(contract.propertyId);
        const candidates = buildingIdsByPropertyName.get(contract.propertyName);
        const matchingName = candidates?.size === 1 ? candidates.values().next().value : null;
        const building = buildingById.get(contract.buildingId || linked?.buildingId || matchingName);
        return {
            buildingId: building?.id ?? UNKNOWN_BUILDING,
            buildingName: building?.name ?? '館別未記錄',
            buildingOrder: building?.order ?? buildings.length
        };
    }

    const approvedPaths = new Map();
    const rows = [];
    for (const submission of submissions) {
        const contract = contractById.get(submission.contract_id);
        if (!contract) continue;
        const status = submission.status === 'rejected' && submission.review_note?.includes('略過不處理')
            ? 'ignored' : submission.status;
        const path = status === 'approved' ? submission.final_storage_path
            : status === 'pending' ? submission.storage_path : null;
        if (status === 'approved' && path) {
            if (!approvedPaths.has(contract.id)) approvedPaths.set(contract.id, new Set());
            approvedPaths.get(contract.id).add(path);
        }
        rows.push({
            contract, status, path, ...location(contract),
            submittedAt: submission.submitted_at,
            name: submission.original_file_name || '簽署檔',
            source: submission.storage_path?.split('/').at(-1).startsWith('online_') ? '電子簽名' : 'LINE 回傳'
        });
    }
    for (const contract of contracts) {
        const path = contract.signedFileUrl;
        if (!path || path === 'MANUAL_MARKED' || approvedPaths.get(contract.id)?.has(path)) continue;
        rows.push({ contract, status: 'approved', path, ...location(contract), name: '簽署檔', source: '既有簽署檔' });
    }
    return rows;
}

export function browseReturnedContracts(rows, { search = '', status = '', buildingId = '', sort = 'newest' } = {}) {
    const phrase = search.trim().toLowerCase();
    const filtered = rows.filter(row =>
        (!status || row.status === status)
        && (!buildingId || row.buildingId === buildingId)
        && [row.contract.id, row.contract.tenant, row.contract.propertyName, row.buildingName, row.name]
            .join(' ').toLowerCase().includes(phrase));

    return filtered.map(row => ({ row, time: Date.parse(row.submittedAt || '') })).sort((a, b) => {
        if (sort === 'building' && a.row.buildingOrder !== b.row.buildingOrder) {
            return a.row.buildingOrder - b.row.buildingOrder;
        }
        if (sort === 'archived' && (a.row.status === 'approved') !== (b.row.status === 'approved')) {
            return Number(b.row.status === 'approved') - Number(a.row.status === 'approved');
        }
        const aDated = Number.isFinite(a.time);
        const bDated = Number.isFinite(b.time);
        if (aDated !== bDated) return Number(bDated) - Number(aDated);
        if (!aDated) return 0;
        return sort === 'oldest' ? a.time - b.time : b.time - a.time;
    }).map(({ row }) => row);
}
