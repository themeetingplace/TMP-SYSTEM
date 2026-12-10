import assert from 'node:assert/strict';
import { browseReturnedContracts, buildReturnedContractRows } from '../js/utils/returnedContracts.js';

const buildings = [{ id: 'B2', name: '松山館' }, { id: 'B1', name: '信義館' }];
const properties = [
    { id: 'P1', name: 'R1-A', buildingId: 'B1' },
    { id: 'P2', name: 'R1-A', buildingId: 'B2' },
    { id: 'P3', name: '信義館 R2-A', buildingId: 'B1' }
];
const contracts = [
    { id: 'C1', tenant: '甲', buildingId: 'B2', propertyName: 'R1-A' },
    { id: 'C2', tenant: '乙', propertyId: 'P1', propertyName: 'R1-A', signedFileUrl: 'final.pdf' },
    { id: 'C3', tenant: '丙', propertyName: '信義館 R2-A' },
    { id: 'C4', tenant: '丁', propertyName: 'R1-A', signedFileUrl: 'old.pdf' },
    { id: 'C5', signedFileUrl: 'MANUAL_MARKED' },
    { id: 'C6', tenant: '戊', buildingId: 'B2' }
];
const rows = buildReturnedContractRows([
    { contract_id: 'C1', status: 'pending', storage_path: 'pending/online_1.pdf', submitted_at: '2026-12-10T13:00+08:00' },
    { contract_id: 'C2', status: 'approved', final_storage_path: 'final.pdf', submitted_at: '2026-12-09T04:00Z' },
    { contract_id: 'C3', status: 'rejected', review_note: '略過不處理', submitted_at: '2026-12-10T02:00Z' },
    { contract_id: 'C6', status: 'expired', submitted_at: 'invalid' },
    { contract_id: 'OTHER_MODE', status: 'pending' }
], contracts, { buildings, properties });

const ids = result => result.map(row => row.contract.id);
assert.deepEqual(ids(browseReturnedContracts(rows)), ['C1', 'C3', 'C2', 'C6', 'C4']);
assert.deepEqual(ids(browseReturnedContracts(rows, { sort: 'oldest' })), ['C2', 'C3', 'C1', 'C6', 'C4']);
assert.deepEqual(ids(browseReturnedContracts(rows, { sort: 'building' })), ['C1', 'C6', 'C3', 'C2', 'C4']);
assert.deepEqual(ids(browseReturnedContracts(rows, { sort: 'archived' })), ['C2', 'C4', 'C1', 'C3', 'C6']);
const archived = browseReturnedContracts(rows, { search: ' 信義館 ', buildingId: 'B1', status: 'approved', sort: 'oldest' });
assert.deepEqual(ids(archived), ['C2']);
assert.equal(archived[0].path, 'final.pdf');
assert.equal(browseReturnedContracts(rows, { status: 'ignored' })[0].buildingId, 'B1');
assert.equal(rows.find(row => row.contract.id === 'C4').buildingName, '館別未記錄');
console.log('Returned contract order, building scope, status, search and legacy archive checks passed');
