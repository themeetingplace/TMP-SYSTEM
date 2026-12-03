import { mockData } from '../data.js';
import { supabase } from '../supabase.js';
import { getMode } from '../utils/appMode.js';
import { filterContractsByMode } from '../utils/modeFilter.js';
import { escapeHtml as esc } from '../utils/escape.js';
import { resolveSignedPdfUrl } from '../utils/line.js';
import { openModal, showToast } from '../utils/ui.js';

const STATUSES = {
    pending: ['待確認', 'warning'],
    approved: ['已歸檔', 'success'],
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

function buildReturnedContractRows(submissions, contracts) {
    const contractById = new Map(contracts.map(contract => [contract.id, contract]));
    const approvedPaths = new Set();
    const rows = [];
    for (const submission of submissions) {
        const contract = contractById.get(submission.contract_id);
        if (!contract) continue;
        const status = submission.status === 'rejected' && submission.review_note?.includes('略過不處理')
            ? 'ignored' : submission.status;
        const path = status === 'approved' ? submission.final_storage_path
            : status === 'pending' ? submission.storage_path : null;
        if (status === 'approved' && path) approvedPaths.add(JSON.stringify([contract.id, path]));
        rows.push({
            contract, status, path, submittedAt: submission.submitted_at,
            name: submission.original_file_name || '簽署檔',
            source: submission.storage_path?.split('/').at(-1).startsWith('online_') ? '電子簽名' : 'LINE 回傳'
        });
    }
    for (const contract of contracts) {
        const path = contract.signedFileUrl;
        if (!path || path === 'MANUAL_MARKED' || approvedPaths.has(JSON.stringify([contract.id, path]))) continue;
        rows.push({ contract, status: 'approved', path, name: '簽署檔', source: '既有簽署檔' });
    }
    return rows;
}

function renderEntry(row, index) {
    const { contract, status, path, submittedAt, name, source } = row;
    const [label, color] = STATUSES[status];
    const time = submittedAt ? dateTime.format(new Date(submittedAt)) : '回傳時間未記錄';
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
                    <span>${esc(contract.propertyName?.replace('聚空間 - ', '') || '物件未記錄')}</span>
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
                const phrase = search.value.trim().toLowerCase();
                const filtered = rows.filter(({ contract, status: rowStatus, name }) =>
                    (!status.value || rowStatus === status.value)
                    && [contract.id, contract.tenant, contract.propertyName, name].join(' ').toLowerCase().includes(phrase));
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
                    rows = buildReturnedContractRows(submissions, filterContractsByMode(mockData.contracts, mode));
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
