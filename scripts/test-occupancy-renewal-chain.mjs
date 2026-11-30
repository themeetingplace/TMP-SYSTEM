import assert from 'node:assert/strict';
import { bedOccupancyOn, buildRenderableOccupancyChains, contractsForOccupancyBed, occupancyDateISO } from '../js/utils/occupancyContractChains.js';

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

const [old, current, next] = contracts;
const renewal = { ...next, parentContractId: current.id };
assert.deepEqual(bedOccupancyOn([current, renewal], '2026-11-30'), { current, future: renewal });
assert.deepEqual(bedOccupancyOn([old, current, renewal], '2026-11-30'), { current, future: renewal });
assert.deepEqual(bedOccupancyOn([current, renewal], '2026-12-04'), { current: renewal, future: null });
assert.deepEqual(bedOccupancyOn([current], '2026-11-30'), { current: null, future: null });
assert.deepEqual(bedOccupancyOn([renewal], '2026-11-30'), { current: null, future: renewal });
assert.deepEqual(bedOccupancyOn([old], '2026-11-30'), { current: old, future: null });
const scheduledMoveOut = { ...old, pendingTerminationDate: '2026-11-30' };
assert.equal(bedOccupancyOn([scheduledMoveOut], '2026-11-29').current, scheduledMoveOut);
assert.equal(bedOccupancyOn([scheduledMoveOut], '2026-11-30').current, null);
assert.equal(bedOccupancyOn([{ ...old, contractType: 'managed-owner' }], '2026-10-15').current, null);
assert.equal(occupancyDateISO(new Date('2026-11-29T16:00:00Z')), '2026-11-30');

const bedA = { id: 'P1', name: 'R3-A', buildingId: 'B1' };
const bedB = { id: 'P2', name: 'R3-A', buildingId: 'B2' };
const leaseForA = { ...current, propertyId: 'P1', propertyName: '舊床名' };
const leaseForB = { ...renewal, propertyName: 'R3-A', buildingId: 'B2' };
const ambiguousLease = { ...old, propertyName: 'R3-A' };
assert.deepEqual(contractsForOccupancyBed(bedA, [bedA, bedB], [leaseForA, leaseForB, ambiguousLease]), [leaseForA]);
assert.deepEqual(contractsForOccupancyBed(bedB, [bedA, bedB], [leaseForA, leaseForB, ambiguousLease]), [leaseForB]);

console.log('✅ occupancy renewal chain tests passed');
