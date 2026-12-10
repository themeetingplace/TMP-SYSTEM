import { getSortedBuildings, mockData } from '../data.js';
import { supabase } from '../supabase.js';
import { getMode } from '../utils/appMode.js';
import { currentModeBuildingIdSet, filterContractsByMode } from '../utils/modeFilter.js';
import { escapeHtml as esc } from '../utils/escape.js';
import { resolveSignedPdfUrl } from '../utils/line.js';
import { browseReturnedContracts, buildReturnedContractRows } from '../utils/returnedContracts.js';
import { openModal, showToast } from '../utils/ui.js';

const STATUSES = {
    pending: ['待確認', 'warning'],
    approved: ['歸檔成功', 'success'],
    rejected: ['已退回', 'danger'],
    ignored: ['已略過', 'muted'],
    expired: ['已逾期', 'muted']
};
const dateTime = new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei', dateStyle: 'medium', timeStyle: 'short'
});

async function loadSubmissions() {
    const rows = [];
    const pageSize = 500;
    for (let offset = 0; ; offset += pageSize) {
        const { data, error } = await supabase.from('contract_signature_submissions')
            .select('id,contract_id,storage_path,final_storage_path,original_file_name,status,submitted_at,review_note')
            .order('submitted_at', { ascending: false })
            .order('id', { ascending: false })
            .range(offset, offset + pageSize - 1);
        if (error) throw error;
        rows.push(...data);
        if (data.length < pageSize) return rows;
    }
}

function renderEntry(row, index) {
    const { contract, status, path, submittedAt, name, source, buildingName } = row;
    const [label, color] = STATUSES[status] || ['狀態未記錄', 'muted'];
    const submittedTime = Date.parse(submittedAt || '');
    const time = Number.isFinite(submittedTime) ? dateTime.format(submittedTime) : '回傳時間未記錄';
    const propertyName = contract.propertyName?.replace('聚空間 - ', '') || '';
    const location = [propertyName.includes(buildingName) ? '' : buildingName, propertyName].filter(Boolean).join(' · ');
    return `
        <article class="signature-review-item">
            <div class="signature-review-file-icon"><i class="ph ph-file-text" aria-hidden="true"></i></div>
            <div class="signature-review-copy">
                <div class="signature-review-title-line">
                    <strong>${esc(contract.id)}</strong>
                    <span>${esc(contract.tenant || '租客未記錄')}</span>
                    <span class="status-badge ${color}">${label}</span>
                </div>
                <div class="signature-review-meta">
                    <span>${esc(location)}</span>
                    <span>${source} · ${esc(time)}</span>
                    <span class="returned-contract-filename">${esc(name)}</span>
                </div>
            </div>
            <div class="signature-review-actions">
                ${path ? `<button type="button" class="btn btn-outline" data-returned-preview="${index}"><i class="ph ph-eye" aria-hidden="true"></i> 預覽</button>`
                    : '<span class="signature-review-meta">檔案已無法預覽</span>'}
            </div>
        </article>`;
}

export function openReturnedContracts() {
    if (window.__currentRole !== 'owner') return;
    const mode = getMode();
    openModal({
        title: '回傳合約',
        maxWidth: 860,
        bodyHtml: `
            <div class="returned-contract-filters">
                <input type="search" class="form-input" data-returned-search aria-label="搜尋回傳合約" placeholder="搜尋合約編號、租客或館別">
                <select class="form-input" data-returned-sort aria-label="回傳合約排序">
                    <option value="newest">最新回傳優先</option>
                    <option value="oldest">最舊回傳優先</option>
                    <option value="building">依館別排序</option>
                    <option value="archived">歸檔成功優先</option>
                </select>
                <select class="form-input" data-returned-building aria-label="回傳合約館別">
                    <option value="">全部館別</option>
                </select>
                <select class="form-input" data-returned-status aria-label="回傳合約狀態">
                    <option value="">全部狀態</option>
                    ${Object.entries(STATUSES).map(([key, [label]]) => `<option value="${key}">${label}</option>`).join('')}
                </select>
                <button type="button" class="btn btn-outline" data-returned-reload>重新整理</button>
            </div>
            <p class="signature-review-meta" data-returned-count role="status"></p>
            <div class="signature-review-list" data-returned-list></div>
            <button type="button" class="btn btn-outline returned-contract-more" data-returned-more hidden>顯示更多</button>`,
        onMount(overlay) {
            const search = overlay.querySelector('[data-returned-search]');
            const sort = overlay.querySelector('[data-returned-sort]');
            const building = overlay.querySelector('[data-returned-building]');
            const status = overlay.querySelector('[data-returned-status]');
            const reloadButton = overlay.querySelector('[data-returned-reload]');
            const count = overlay.querySelector('[data-returned-count]');
            const list = overlay.querySelector('[data-returned-list]');
            const more = overlay.querySelector('[data-returned-more]');
            const canDisplay = () => overlay.isConnected && !overlay.classList.contains('is-closing')
                && window.__currentRole === 'owner' && getMode() === mode;
            const pageSize = 30;
            let rows = [];
            let shown = [];
            let ready = false;
            let limit = pageSize;

            function render() {
                if (!ready || !canDisplay()) return;
                const filtered = browseReturnedContracts(rows, {
                    search: search.value, status: status.value, buildingId: building.value, sort: sort.value
                });
                shown = filtered.slice(0, limit);
                count.textContent = `共 ${filtered.length} 筆`;
                list.innerHTML = shown.length ? shown.map(renderEntry).join('') : '<p>沒有符合條件的回傳合約。</p>';
                more.hidden = shown.length >= filtered.length;
            }

            async function reload() {
                ready = false;
                reloadButton.disabled = true;
                count.textContent = '載入回傳紀錄中…';
                list.replaceChildren();
                more.hidden = true;
                try {
                    const submissions = await loadSubmissions();
                    if (!canDisplay()) return;
                    const allowed = currentModeBuildingIdSet(mode);
                    const buildings = getSortedBuildings().filter(item => allowed.has(item.id));
                    rows = buildReturnedContractRows(submissions, filterContractsByMode(mockData.contracts, mode), {
                        buildings, properties: mockData.properties
                    });
                    const previousBuilding = building.value;
                    const buildingsWithReturns = new Map(rows.map(row => [row.buildingId, row]));
                    const options = [...buildingsWithReturns.values()].sort((a, b) => a.buildingOrder - b.buildingOrder);
                    building.replaceChildren(new Option('全部館別', ''),
                        ...options.map(row => new Option(row.buildingName, row.buildingId)));
                    if (buildingsWithReturns.has(previousBuilding)) building.value = previousBuilding;
                    ready = true;
                    render();
                } catch (error) {
                    console.warn('[returned-contracts] load failed', error);
                    if (canDisplay()) count.textContent = '回傳紀錄載入失敗，請重新整理。';
                } finally {
                    reloadButton.disabled = false;
                }
            }

            function resetFilter() {
                limit = pageSize;
                render();
            }
            search.addEventListener('input', resetFilter);
            sort.addEventListener('change', resetFilter);
            building.addEventListener('change', resetFilter);
            status.addEventListener('change', resetFilter);
            more.addEventListener('click', () => { limit += pageSize; render(); });
            reloadButton.addEventListener('click', reload);
            list.addEventListener('click', async event => {
                const button = event.target.closest('[data-returned-preview]');
                const path = button && shown[Number(button.dataset.returnedPreview)]?.path;
                if (!path || !canDisplay()) return;
                const tab = window.open('about:blank', '_blank');
                if (!tab) {
                    showToast('請允許彈出視窗後再預覽。', 'warning');
                    return;
                }
                tab.opener = null;
                button.disabled = true;
                try {
                    const pdfUrl = new URL(await resolveSignedPdfUrl(path));
                    if (!canDisplay() || !['https:', 'http:'].includes(pdfUrl.protocol)) throw new Error('Preview unavailable');
                    tab.location.replace(pdfUrl.href);
                } catch (error) {
                    tab.close();
                    if (canDisplay()) showToast('無法預覽這份簽署檔，請確認檔案仍存在。', 'warning');
                } finally {
                    button.disabled = false;
                }
            });
            void reload();
        }
    });
}
