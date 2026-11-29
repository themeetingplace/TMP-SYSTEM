import assert from 'node:assert/strict';
import { buildRenderableOccupancyChains } from '../js/utils/occupancyContractChains.js';

const contracts = [
    { id: 'C385', tenant: '吳堅瑋', startDate: '2026-10-05', endDate: '2026-11-04', renewalState: 'active' },
    { id: 'C475', tenant: '吳堅瑋', startDate: '2026-11-04', endDate: '2026-12-04', renewalState: 'renewed' },
    { id: 'C547', tenant: '吳堅瑋', startDate: '2026-12-04', endDate: '2027-01-03', renewalState: 'active' },
    { id: 'C023', tenant: '舊房客', startDate: '2026-06-04', endDate: '2026-07-04', renewalState: 'renewed' }
];

const chains = buildRenderableOccupancyChains(contracts);
assert.equal(chains.length, 1, '純歷史 renewed 合約不應另外產生住房列');
assert.deepEqual(chains[0].map(c => c.id), ['C385', 'C475', 'C547'], 'renewed 中間合約應串起前後兩期合約');

const differentTenant = buildRenderableOccupancyChains([
    ...contracts.slice(0, 3),
    { id: 'C600', tenant: '另一位房客', startDate: '2027-01-03', endDate: '2027-02-03', renewalState: 'active' }
]);
assert.equal(differentTenant.length, 2, '不同租客即使日期相接也必須分列');

console.log('✅ occupancy renewal chain tests passed');
