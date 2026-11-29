const VISIBLE_STATES = new Set(['active', 'snoozed']);
const CHAINABLE_STATES = new Set(['active', 'snoozed', 'renewed']);

function daysBetween(d1, d2) {
    if (!d1 || !d2) return Infinity;
    const a = Date.parse(`${d1}T00:00:00Z`);
    const b = Date.parse(`${d2}T00:00:00Z`);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return Infinity;
    return Math.abs(a - b) / 86400000;
}

// 把同床、同租客的接續合約串成一條時間軸。
// parentContractId 是最優先的明確關聯；歷史／手動建立且未寫 parent 的資料，
// 僅在租客相同且日期緊接時才作為顯示層 fallback，不回寫業務狀態。
export function buildContractChains(contracts) {
    const ordered = [...contracts].sort((a, b) =>
        (a.startDate || '').localeCompare(b.startDate || '')
        || (a.createdAt || '').localeCompare(b.createdAt || '')
        || String(a.id || '').localeCompare(String(b.id || ''))
    );
    const consumed = new Set();
    const chains = [];

    for (const contract of ordered) {
        if (consumed.has(contract.id)) continue;
        const chain = [contract];
        consumed.add(contract.id);
        let current = contract;

        while (true) {
            const next = ordered.find(candidate => {
                if (consumed.has(candidate.id)) return false;
                if (candidate.tenant !== current.tenant) return false;
                if (candidate.parentContractId === current.id) return true;
                return daysBetween(current.endDate, candidate.startDate) <= 1;
            });
            if (!next) break;
            chain.push(next);
            consumed.add(next.id);
            current = next;
        }
        chains.push(chain);
    }

    return chains;
}

// 已續約的中間合約仍要保留作為「橋樑」，否則 A(active) → B(renewed)
// → C(active) 會因 B 被列表排除而錯誤拆成 A、C 兩列。
// 純歷史 renewed 鏈不顯示，只有含 active/snoozed 的鏈會回傳。
export function buildRenderableOccupancyChains(contracts) {
    const chainable = contracts.filter(c => CHAINABLE_STATES.has(c.renewalState));
    return buildContractChains(chainable)
        .filter(chain => chain.some(c => VISIBLE_STATES.has(c.renewalState)));
}
