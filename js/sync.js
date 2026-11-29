// 雲端優先同步引擎 (multi-device)
//
// 設計：
//   * Supabase 是唯一真實來源
//   * 開機 bootstrap() 必拉一次完整資料才渲染 UI
//   * Realtime 訂閱所有表 — 別人改了會立刻收到並 re-render
//   * 寫入：本機 mockData 即時更新 (UI 不卡) + debounced push 1.5s
//   * localStorage 只當斷網時的緊急備援
//
// 對外 API (掛 window)：
//   pullFromSupabase()     手動拉
//   pushToSupabase()       手動推
//   syncStatus()           查狀態
//   migrateToSupabase()    完整遷移 (在 migrate-to-supabase.js)
//
// 內部事件：
//   'bms:persist'             data.js persist() 後 → 排程 push
//   'bms:template-changed'    合約樣板變更 → 立即 push 大欄位
//   'bms:data-changed'        資料變動 → app.js 重新渲染當前頁

import { supabase } from './supabase.js';
import {
    mockData,
    runMigration,
    dirtyRows,
    clearDirty,
    captureDirtyRevisions,
    hasDirtyRows
} from './data.js';
import { TABLES, SMALL_TABLES, LARGE_TABLES } from './db-mapping.js';
import { isOperationsReadOnly } from './utils/helperAccess.js';

const LAST_SYNC_KEY = 'pms-last-sync';
const LEGACY_LAST_SYNC_KEY = 'bms-last-sync';
const CONTRACT_TEMPLATE_METADATA_COLUMNS = 'building_id,file_name,uploaded_at,created_at,updated_at';
const FOREGROUND_RECONCILE_MIN_MS = 5 * 60 * 1000;
const FULL_RECONCILE_INTERVAL_MS = 24 * 60 * 60 * 1000;
// 增量同步看不到「雲端不存在」的本機孤兒資料。住房畫面以合約為核心，
// 前景每五分鐘額外完整核對 contracts；只多抓一張小表，避免重抓全部資料。
const CONTRACT_FULL_RECONCILE_INTERVAL_MS = 5 * 60 * 1000;

// 一次性 migrate：新 key 沒值就讀舊 key (bms-last-sync) 並刪舊
(function migrateLastSyncKey() {
    if (localStorage.getItem(LAST_SYNC_KEY)) return;
    const legacy = localStorage.getItem(LEGACY_LAST_SYNC_KEY);
    if (legacy) {
        localStorage.setItem(LAST_SYNC_KEY, legacy);
        localStorage.removeItem(LEGACY_LAST_SYNC_KEY);
    }
})();

const state = {
    status: 'idle',  // idle | pulling | pushing | error | offline
    lastSync: localStorage.getItem(LAST_SYNC_KEY) || null,
    error: null,
    online: navigator.onLine,
    realtimeConnected: false,
    pendingChanges: 0,
    pendingByTable: {}
};

// ⚠ 防資料復活: 首次 pull 完成才允許 push 上雲
let firstPullDone = false;

// === Auto-retry on push failure ===
// 3 次指數 backoff (5s → 10s → 20s), 3 次都失敗就停止 (避免無限 spam)
let retryAttempt = 0;
const RETRY_MAX = 3;
let retryTimer = null;
function scheduleAutoRetry() {
    if (retryAttempt >= RETRY_MAX) {
        console.warn(`[sync] 已重試 ${RETRY_MAX} 次仍失敗, 停止自動重試 (請手動重整或按重試)`);
        if (window.showToast) window.showToast(`同步失敗多次, 請 F5 重整或看 console 錯誤`, 'danger', 8000);
        return;
    }
    clearTimeout(retryTimer);
    const delay = 5000 * Math.pow(2, retryAttempt);
    retryAttempt++;
    console.log(`[sync] 自動重試 ${retryAttempt}/${RETRY_MAX} in ${delay/1000}s...`);
    retryTimer = setTimeout(() => {
        pushAll().then(() => {
            if (state.status === 'idle') retryAttempt = 0;  // 成功 → 重置計數
        }).catch(() => {}); // pushAll 已顯示錯誤，避免未處理 Promise
    }, delay);
}
// 成功 push 後重置重試計數 (外部觸發)
function resetRetryCounter() {
    retryAttempt = 0;
    clearTimeout(retryTimer);
}

// ⚠ Dedupe helper: 移除本機 mockData[src] 內同 ID 重複 row
//    PostgreSQL upsert batch 內同 PK 兩筆會回 "ON CONFLICT DO UPDATE cannot affect row a second time"
//    每次 push 前先把 mockData 本身去重一次, 順便修正 source-of-truth
//    註: 所有表的 JS row PK 統一用 'id' (db-mapping.js 內 buildings.pk='id', tenants.pk='id' 等)
function dedupeById(arr, srcKey) {
    if (!Array.isArray(arr) || arr.length === 0) return arr;
    // ⚠ 2026-07-24 修 bug: 這裡原本寫死用 r.id 當主鍵, 但 contractTemplates
    // 這張表的主鍵其實是 buildingId (沒有 id 欄位) — 導致每一列的 r.id 都是
    // undefined, 被 `k == null` 整批當「沒有 id」跳過, seen 永遠是空的, 去重
    // 完變成 0 筆, 直接把 mockData.contractTemplates 整個清空 (上傳合約範本
    // 當下觸發同步, 在寫入完成、驗證讀回來之前的一瞬間清空記憶體, 導致
    // 「本機儲存後驗證失敗」)。跟 pushSmall/pushLarge 裡已經在用的判斷方式對齊。
    const pkField = srcKey === 'contractTemplates' ? 'buildingId' : 'id';
    const seen = new Map();
    arr.forEach(r => {
        if (!r) return;
        const k = r[pkField];
        if (k == null) return;
        // 後寫的覆蓋前寫的 (最新 mutation 勝)
        seen.set(k, r);
    });
    const deduped = Array.from(seen.values());
    if (deduped.length !== arr.length) {
        const removed = arr.length - deduped.length;
        console.warn(`[sync] dedupe ${srcKey}: ${arr.length} → ${deduped.length} (移除 ${removed} 筆重複 ID)`);
        // 同步修正 mockData 本身 (in-place 替換內容, 不換 reference)
        arr.length = 0;
        arr.push(...deduped);
    }
    return arr;
}

const listeners = new Set();
function emit() { listeners.forEach(fn => { try { fn({ ...state }); } catch {} }); }
function countDirtyRows() {
    return Object.values(dirtyRows).reduce((sum, ids) => sum + (ids?.size || 0), 0);
}
function getPendingByTable() {
    return Object.fromEntries(
        Object.entries(dirtyRows)
            .filter(([, ids]) => (ids?.size || 0) > 0)
            .map(([table, ids]) => [table, ids.size])
    );
}
function setStatus(s, error = null) {
    state.pendingChanges = countDirtyRows();
    state.pendingByTable = getPendingByTable();
    // 仍有待上雲資料時不能亮綠燈。舊流程會被下一次成功 pull 蓋回「已同步」。
    if (s === 'idle' && state.pendingChanges > 0) {
        state.status = 'error';
        state.error = error || `仍有 ${state.pendingChanges} 筆本機變更尚未上傳`;
    } else {
        state.status = s;
        state.error = error;
    }
    emit();
}
function markPullComplete(cursor) {
    state.lastSync = cursor;
    localStorage.setItem(LAST_SYNC_KEY, cursor);
}
export function onSyncChange(fn) {
    listeners.add(fn);
    fn({ ...state });
    return () => listeners.delete(fn);
}
export function syncStatus() { return { ...state }; }

// === Pull：Supabase → mockData (per-row 比較) ===
// 設計重點：
//   1. 並行鎖 pullInFlight — bootstrap / online / realtime reconnect 同時觸發只跑 1 次
//   2. Per-table apply — 每張表獨立 fetch + apply；單表失敗其他表照樣套用
//   3. mockData[t.src] 沒初始化的補 [] guard，新表加進 TABLES 不會 crash
//
// 為什麼不做「全部成功才 commit」(rollback)：那會造成單表失敗時，整個本機停留在 data.js
// 的 demo 預設 (含「王大明」等假資料)，UI 直接看到 mock 跑出來 — 比讓部分表更新還糟。
let pullInFlight = null;
let lastFullPullAt = 0;
let lastContractFullPullAt = 0;
export async function pullAll({ mode = 'full', reason = 'manual', tableKeys = null } = {}) {
    if (pullInFlight) return pullInFlight;
    pullInFlight = (async () => {
        if (!navigator.onLine) { setStatus('offline'); throw new Error('離線'); }
        setStatus('pulling');
        const lastPullAt = state.lastSync || '1970-01-01T00:00:00Z';
        const pullCursor = new Date().toISOString();
        const incremental = mode === 'incremental' && Boolean(state.lastSync);
        const selectedTables = Array.isArray(tableKeys)
            ? TABLES.filter(t => tableKeys.includes(t.key))
            : TABLES;
        const isFullScope = !Array.isArray(tableKeys);
        console.group(`[sync] ${incremental ? 'incremental' : 'full'} pull (${reason}, cursor = ${lastPullAt})`);
        const tableErrors = [];
        try {
            for (const t of selectedTables) {
                try {
                    const columns = t.src === 'contractTemplates'
                        ? CONTRACT_TEMPLATE_METADATA_COLUMNS
                        : '*';
                    let query = supabase.from(t.key).select(columns);
                    if (incremental) query = query.gt('updated_at', lastPullAt);
                    const { data, error } = await query;
                    if (error) throw new Error(error.message);

                    const pkJs = t.pk === 'building_id' ? 'buildingId' : 'id';
                    if (!Array.isArray(mockData[t.src])) mockData[t.src] = [];
                    const localById = new Map();
                    mockData[t.src].forEach(r => localById.set(r[pkJs], r));
                    const remoteIds = incremental ? null : new Set((data || []).map(r => r[t.pk]));

                    const dirtySet = isOperationsReadOnly() ? null : dirtyRows[t.src];
                    let added = 0, replaced = 0, preserved = 0;
                    (data || []).forEach(raw => {
                        const id = raw[t.pk];
                        const local = localById.get(id);
                        const converted = t.fromDb(raw);
                        // 本機尚未上雲的 row 不可被 pull 回來的舊資料蓋掉。
                        if (local && dirtySet?.has(id)) {
                            preserved++;
                            return;
                        }
                        if (!local) {
                            mockData[t.src].push(converted);
                            added++;
                        } else {
                            // 一律以雲端為準 (拿掉 updated_at > lastPullAt 的優化 —
                            // 會讓本機 mockData demo 殘留 [王大明 P001 等] 一直留著)
                            Object.assign(local, converted);
                            replaced++;
                        }
                    });
                    // 只有完整同步能用 remoteIds 判斷刪除；增量同步的缺席不代表遠端已刪。
                    let removed = 0;
                    if (!incremental) {
                        const beforeLen = mockData[t.src].length;
                        mockData[t.src] = mockData[t.src].filter(r =>
                            remoteIds.has(r[pkJs]) || dirtySet?.has(r[pkJs])
                        );
                        removed = beforeLen - mockData[t.src].length;
                    }
                    console.log(`  ⬇ ${t.key}: +${added} / ↺${replaced} / 🛡${preserved} / 🗑${removed}`);
                } catch (tableErr) {
                    // 單表失敗：log 但不打斷其他表
                    tableErrors.push({ table: t.key, error: tableErr.message });
                    console.error(`  ❌ ${t.key} 失敗 (其他表照常):`, tableErr.message);
                }
            }
            runMigration();
            window.dispatchEvent(new CustomEvent('bms:data-changed', { detail: { source: 'pull' } }));
            if (tableErrors.length === 0) {
                if (isFullScope) {
                    firstPullDone = true;  // ✅ bootstrap pull 過關，允許 push (防資料復活第一道閘)
                    markPullComplete(pullCursor);
                    if (!incremental) lastFullPullAt = Date.now();
                }
                if (!incremental && selectedTables.some(t => t.key === 'contracts')) {
                    lastContractFullPullAt = Date.now();
                }
                setStatus('idle');
                console.log('✅ pull 完成 (firstPullDone=true，push 解鎖)');
            } else {
                setStatus('error', `${tableErrors.length} 表 pull 失敗 (其他成功)`);
                console.warn(`⚠ pull 部分失敗:`, tableErrors);
            }
            return { success: tableErrors.length === 0, tableErrors };
        } catch (e) {
            setStatus('error', e.message);
            console.error('[sync] pull 失敗:', e);
            throw e;
        } finally {
            console.groupEnd();
            pullInFlight = null;
        }
    })();
    return pullInFlight;
}

// === Push 小表 ===
// 三層防禦防資料復活:
//   1. firstPullDone gate — 首次 pull 完成才能推 (避免 stale localStorage blind 上雲)
//   2. Sanity check — 雲端 0 筆 + 本機 >5 筆 = 強烈懷疑是 zombie restore，abort + 紅 toast
//   3. catch error 也 abort 整批，避免半推半就
//   4. in-flight lock — 多條 push 路徑 (bms:persist / online / template-changed) 序列化
let pushInFlight = null;
async function pushSmall() {
    if (pushInFlight) return pushInFlight;       // audit: 防止三條 push 路徑併發 (race + status 閃爍)
    let pushSucceeded = false;
    pushInFlight = (async () => {
        if (!navigator.onLine) return;
        if (!firstPullDone) {
            console.warn('[sync] skip pushSmall — bootstrap pull 未完成 (防資料復活)');
            return;
        }
        setStatus('pushing');
        // ⚠ 在 push 開始就 markJustPushed —
        //   若某表 push 失敗 throw, 已經 upsert 成功的表 echo 還是會回來;
        //   原本 markJustPushed 在 loop 之後才執行 → 這些 echo 變「外人改的」 → 觸發 re-render → 畫面跳
        markJustPushed();
        const tableErrors = [];
        try {
            for (const t of SMALL_TABLES) {
                try {
                // ⚠ 防呆: 本機 mockData 若有同 ID 重複 row → upsert batch 內同 PK 多筆會被 PostgreSQL 拒收 (ON CONFLICT DO UPDATE cannot affect row a second time)
                // 推之前先 dedupe + 同步修正 mockData 本身
                // === Dirty-row filter: 只推有標記的 row ===
                // 每個 row 的 PK field 不同 (contractTemplates 用 buildingId, 其他用 id)
                const pkJs = t.src === 'contractTemplates' ? 'buildingId' : 'id';
                const dirtySet = dirtyRows[t.src];
                const dedupeBeforePush = dedupeById(mockData[t.src] || [], t.src);
                let rows;
                let dirtyIds = [];
                let dirtyRevisionSnapshot = new Map();
                if (dirtySet && dirtySet.size > 0) {
                    dirtyIds = Array.from(dirtySet);
                    dirtyRevisionSnapshot = captureDirtyRevisions(t.src, dirtyIds);
                    const dirtyRowObjects = dedupeBeforePush.filter(r => dirtyIds.includes(r[pkJs]));
                    rows = dirtyRowObjects.map(t.toDb);
                    console.log(`[sync] ${t.key} dirty push: ${rows.length}/${dedupeBeforePush.length} rows (${dirtyIds.length} marked)`);
                    // 若 dirty 有 id 但 mockData 找不到對應 row → 該 row 已被刪, 清 dirty (避免 leak)
                    if (rows.length < dirtyIds.length) {
                        const foundIds = new Set(dirtyRowObjects.map(r => r[pkJs]));
                        const missingIds = dirtyIds.filter(id => !foundIds.has(id));
                        if (missingIds.length > 0) {
                            console.log(`[sync] ${t.key} clear leaked dirty:`, missingIds);
                            clearDirty(t.src, missingIds);
                        }
                    }
                } else {
                    continue;
                }
                if (rows.length === 0) continue;
                // sanity check zombie restore 只在大量 push 時檢查 (dirty 通常 <5 筆, 大部分跳過)
                if (rows.length > 5) {
                    const { count: remoteCount } = await supabase.from(t.key).select('*', { count: 'exact', head: true });
                    if (remoteCount === 0) {
                        const msg = `偵測到 zombie restore: 雲端 ${t.key} 是 0 筆但本機有 ${rows.length} 筆，拒絕 push`;
                        console.warn(`[sync] ${msg}`);
                        if (window.showToast) window.showToast(msg, 'danger', 12000);
                        setStatus('error', msg);
                        throw new Error(msg);
                    }
                }
                let { data: returned, error } = await supabase.from(t.key).upsert(rows, { onConflict: t.pk }).select('*');
                if (error && rows.length > 1) {
                    // 批次中只要一筆格式錯誤，Postgres 會整批退回。改逐筆補送，
                    // 讓正常資料先完成，只保留真正錯誤的 ID 在 dirty journal。
                    console.warn(`[sync] ${t.key} 批次上傳失敗，改為逐筆隔離:`, error.message);
                    const succeededIds = [];
                    const isolatedReturned = [];
                    const rowErrors = [];
                    for (const row of rows) {
                        const rowId = row[t.pk];
                        const { data: oneReturned, error: oneError } = await supabase
                            .from(t.key)
                            .upsert([row], { onConflict: t.pk })
                            .select('*');
                        if (oneError) {
                            rowErrors.push({ id: rowId, error: oneError.message });
                        } else {
                            succeededIds.push(rowId);
                            isolatedReturned.push(...(oneReturned || []));
                        }
                    }
                    clearDirty(t.src, succeededIds, dirtyRevisionSnapshot);
                    returned = isolatedReturned;
                    if (rowErrors.length > 0) {
                        const detail = rowErrors.map(item => `${item.id}: ${item.error}`).join('；');
                        console.error(`[sync] ${t.key} 單筆上傳失敗:`, rowErrors);
                        error = new Error(detail);
                    } else {
                        error = null;
                    }
                } else if (!error) {
                    clearDirty(t.src, dirtyIds, dirtyRevisionSnapshot);
                }
                if (error) {
                    console.error(`[sync] ${t.key} push 失敗:`, error);
                    console.error(`  dirtyIds:`, dirtyIds);
                    throw new Error(error.message);
                }
                markJustPushed();
                (returned || []).forEach(r => {
                    if (r?.[t.pk] && r?.updated_at) markRowPushed(t.key, r[t.pk], r.updated_at);
                });
                } catch (tableError) {
                    // 單一表失敗不能阻擋後面的表；否則前面的資料若有問題，
                    // contracts 會永遠沒有機會上雲，形成只有一個帳號看得到的合約。
                    tableErrors.push({ table: t.key, error: tableError.message });
                    console.error(`[sync] ${t.key} push 跳過，繼續處理其他表:`, tableError);
                }
            }
            if (tableErrors.length > 0) {
                throw new Error(tableErrors.map(e => `${e.table}: ${e.error}`).join('；'));
            }
            setStatus('idle');
            pushSucceeded = true;
            return { success: true };
        } catch (e) {
            setStatus('error', e.message);
            console.error('[sync] push 失敗:', e);
            return { success: false, error: e.message };
        }
    })().finally(() => {
        pushInFlight = null;
        // push 期間同一筆若又被編輯，revision 不同所以不會被 clear；立刻補送最新版。
        if (pushSucceeded && hasDirtyRows(SMALL_TABLES.map(t => t.src))) schedulePush(0);
    });
    return pushInFlight;
}

async function pushLarge() {
    if (!navigator.onLine) return;
    if (!firstPullDone) {
        console.warn('[sync] skip pushLarge — bootstrap pull 未完成');
        return;
    }
    setStatus('pushing');
    markJustPushed();  // 防 partial push echo 被誤判
    try {
        for (const t of LARGE_TABLES) {
            const pkJs = t.src === 'contractTemplates' ? 'buildingId' : 'id';
            const dirtySet = dirtyRows[t.src];
            const dedupeBeforePush = dedupeById(mockData[t.src] || [], t.src);
            let rows;
            let dirtyIds = [];
            let dirtyRevisionSnapshot = new Map();
            if (dirtySet && dirtySet.size > 0) {
                dirtyIds = Array.from(dirtySet);
                dirtyRevisionSnapshot = captureDirtyRevisions(t.src, dirtyIds);
                const dirtyRowObjects = dedupeBeforePush.filter(r => dirtyIds.includes(r[pkJs]));
                rows = dirtyRowObjects.map(t.toDb);
                console.log(`[sync] ${t.key} dirty push: ${rows.length}/${dedupeBeforePush.length} rows (${dirtyIds.length} marked)`);
                if (rows.length < dirtyIds.length) {
                    const foundIds = new Set(dirtyRowObjects.map(r => r[pkJs]));
                    const missingIds = dirtyIds.filter(id => !foundIds.has(id));
                    if (missingIds.length > 0) clearDirty(t.src, missingIds);
                }
            } else {
                continue;
            }
            if (rows.length === 0) continue;
            const returnColumns = t.src === 'contractTemplates'
                ? CONTRACT_TEMPLATE_METADATA_COLUMNS
                : '*';
            const { data: returned, error } = await supabase.from(t.key)
                .upsert(rows, { onConflict: t.pk })
                .select(returnColumns);
            if (error) {
                console.error(`[sync] ${t.key} push 失敗:`, error);
                console.error(`  失敗的 rows (${rows.length} 筆):`, rows);
                if (rows.length === 1) {
                    console.error(`  ⚠ 這筆 row 內容:`, JSON.stringify(rows[0], null, 2));
                }
                throw new Error(`${t.key}: ${error.message}`);
            }
            clearDirty(t.src, dirtyIds, dirtyRevisionSnapshot);
            markJustPushed();
            (returned || []).forEach(r => {
                if (r?.[t.pk] && r?.updated_at) markRowPushed(t.key, r[t.pk], r.updated_at);
            });
        }
        setStatus('idle');
        return { success: true };
    } catch (e) {
        setStatus('error', e.message);
        console.error('[sync] push 大表失敗:', e);
        return { success: false, error: e.message };
    }
}

export async function pushAll() {
    if (isOperationsReadOnly()) return { success: true, readOnly: true };
    const smallResult = await pushSmall();
    const largeResult = await pushLarge();
    const remaining = countDirtyRows();
    if (remaining > 0) {
        const details = [smallResult?.error, largeResult?.error].filter(Boolean);
        const message = details.length > 0
            ? details.join('；')
            : `仍有 ${remaining} 筆本機變更尚未上傳`;
        setStatus('error', message);
        scheduleAutoRetry();
        throw new Error(message);
    }
    resetRetryCounter();
    setStatus('idle');
    return { success: true };
}

let pushTimer = null;
function schedulePush(delay = 300) {
    if (isOperationsReadOnly()) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => { pushAll().catch(() => {}); }, delay);
}
window.addEventListener('bms:persist', () => schedulePush());
window.addEventListener('bms:template-changed', () => { pushAll().catch(() => {}); });

// 刪除事件 → 直接送 DELETE 到 Supabase (upsert 不會處理刪除，否則本機刪了雲端還在，下次 pull 又拉回)
// P2-7: 用 in-flight Set 去重，避免連點刪除按鈕送 N 次 DELETE
// audit: 加 timeout 15s + 失敗 rollback (本機 row 復活到 mockData，避免 pull 復活時 race)
const deleteInFlight = new Set();
const DELETE_TIMEOUT_MS = 15_000;
function withTimeout(promise, ms, label) {
    return Promise.race([
        promise,
        new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} timeout ${ms}ms`)), ms))
    ]);
}
window.addEventListener('bms:delete', async (e) => {
    if (isOperationsReadOnly()) return;
    if (!navigator.onLine) return;
    const { table, id, snapshot } = e.detail || {};  // snapshot = row 被刪前的快照 (caller 可傳)
    if (!table || !id) return;
    const t = TABLES.find(x => x.key === table);
    if (!t) return;
    const key = `${table}/${id}`;
    if (deleteInFlight.has(key)) {
        console.log(`[sync] DELETE ${key} 已在進行中，跳過重複請求`);
        return;
    }
    deleteInFlight.add(key);
    markRecentlyDeleted(table, id);
    try {
        markJustPushed();
        const { error, count } = await withTimeout(
            supabase.from(table).delete({ count: 'exact' }).eq(t.pk, id),
            DELETE_TIMEOUT_MS,
            `DELETE ${table}/${id}`
        );
        if (error) {
            console.error(`[sync] DELETE ${table}/${id} 失敗:`, error);
            setStatus('error', `刪除同步失敗：${error.message}`);
            if (window.showToast) window.showToast(`雲端刪除失敗：${error.message}`, 'danger', 6000);
            // audit: 失敗 rollback — 把 row 加回 mockData，避免下次 pull 把雲端那筆又拉回造成「以為刪了其實沒刪」
            if (snapshot && Array.isArray(mockData[t.src])) {
                const exists = mockData[t.src].some(r => r[t.pk === 'building_id' ? 'buildingId' : 'id'] === id);
                if (!exists) {
                    mockData[t.src].push(snapshot);
                    console.warn(`[sync] DELETE 失敗，rollback ${table}/${id} 回本機`);
                    window.dispatchEvent(new CustomEvent('bms:data-changed', { detail: { source: 'delete-rollback' } }));
                }
            }
            // 延長黑名單期 → 防 30s 內 sync 各種事件又把 row 復活
            markRecentlyDeleted(table, id);
            setTimeout(() => recentlyDeleted.delete(`${table}/${id}`), 30_000);
        } else if (count === 0) {
            // RLS 真的擋掉 DELETE — 本機刪了但雲端還在
            console.warn(`[sync] ⚠ DELETE ${table}/${id} 雲端 0 筆受影響 (RLS 阻擋)`);
            if (window.showToast) {
                window.showToast(
                    `雲端 RLS 阻擋 <code>${table}/${id}</code> 的刪除。請用 Supabase SQL Editor 直接跑 <code>DELETE FROM ${table} WHERE id='${id}'</code>`,
                    'danger',
                    10000
                );
            }
        } else {
            // count 為 null (有些 PostgREST 版本不回 count) 或 >0 都當成功
            console.log(`[sync] 🗑 ${table}/${id} 已從雲端刪除${count != null ? ` (${count} 筆)` : ''}`);
        }
    } catch (err) {
        console.error('[sync] DELETE 異常:', err);
    } finally {
        deleteInFlight.delete(key);
    }
});

// 自家 echo 抑制：剛推完的那 3 秒內，Realtime 回來的事件視為自家迴響，靜默套用不再 dispatch data-changed
let lastPushAt = 0;
function markJustPushed() { lastPushAt = Date.now(); }
function isOwnEcho() { return Date.now() - lastPushAt < 3000; }

// === Per-row dirty timestamp 追蹤 ===
// (audit: 全局 lastPushAt 跨 tab 會誤判 — tab A push 後 tab B 改同一筆的 echo 被認為自家)
// 改成記錄「本機這個 row 最近一次 push 的 updated_at」, realtime 進來時若 incoming.updated_at <= 記錄值
// 就視為自家 echo. 跨 tab 改動因 updated_at 不同會通過.
const rowPushTimestamps = new Map();  // key=`${table}/${id}` → updated_at ISO string
function markRowPushed(table, id, updatedAt) {
    if (id == null || !updatedAt) return;
    rowPushTimestamps.set(`${table}/${id}`, updatedAt);
}
function isOwnRowEcho(table, id, incomingUpdatedAt) {
    if (id == null || !incomingUpdatedAt) return false;
    const last = rowPushTimestamps.get(`${table}/${id}`);
    if (!last) return false;
    return incomingUpdatedAt <= last;
}

// === Realtime — 訂閱所有表 ===
let realtimeChannel = null;
let realtimeEverSubscribed = false;

// P1-11: 斷線重試
// audit: 加上限 10 次 (auth 過期 / 雲端異常時不無限重連耗電池)
let reconnectAttempt = 0;
let reconnectTimer = null;
const RECONNECT_MAX_ATTEMPTS = 10;
function scheduleReconnect() {
    clearTimeout(reconnectTimer);
    if (reconnectAttempt >= RECONNECT_MAX_ATTEMPTS) {
        console.warn(`[sync] Realtime 重連達上限 (${RECONNECT_MAX_ATTEMPTS} 次)，停止自動重連`);
        setStatus('error', 'Realtime 重連失敗多次，請手動重新整理');
        if (window.showToast) window.showToast('Realtime 連線中斷多次，請手動重新整理頁面', 'warning', 8000);
        return;
    }
    // exponential backoff: 2s, 4s, 8s, 16s, 30s (cap)
    const delay = Math.min(30_000, 2_000 * 2 ** reconnectAttempt);
    reconnectAttempt++;
    console.log(`[sync] Realtime reconnect in ${delay/1000}s (attempt #${reconnectAttempt}/${RECONNECT_MAX_ATTEMPTS})`);
    reconnectTimer = setTimeout(() => {
        if (realtimeChannel) {
            try { supabase.removeChannel(realtimeChannel); } catch {}
            realtimeChannel = null;
        }
        startRealtime();
    }, delay);
}

function startRealtime() {
    if (realtimeChannel) return;
    // 合約 PDF 樣板列含大型 base64，不訂閱其完整 row；其 metadata 於完整／增量同步取得，
    // 真正 PDF 由使用者操作時按館別 lazy-load，避免一次更新向每個開啟分頁廣播數 MB。
    let channel = supabase.channel('bms-small-tables');
    SMALL_TABLES.forEach(t => {
        channel = channel.on(
            'postgres_changes',
            { event: '*', schema: 'public', table: t.key },
            handleRealtimeChange
        );
    });
    realtimeChannel = channel.subscribe(status => {
            const wasConnected = state.realtimeConnected;
            state.realtimeConnected = (status === 'SUBSCRIBED');
            console.log(`[sync] Realtime: ${status}`);
            emit();
            if (status === 'SUBSCRIBED') {
                const isReconnect = realtimeEverSubscribed && !wasConnected;
                realtimeEverSubscribed = true;
                reconnectAttempt = 0;  // 連上了重置重試次數
                clearTimeout(reconnectTimer);
                // 每次訂閱成功後都補拉一次：bootstrap full pull 與 Realtime 訂閱之間
                // 存在短暫空窗，另一個帳號若剛好在這時更新，事件不會被收到。
                // 首次連線也核對，避免同床位／租客名稱在不同帳號留下兩個版本。
                if (state.lastSync) {
                    pullAll({ mode: 'incremental', reason: isReconnect ? 'realtime-reconnect' : 'realtime-subscribe' })
                        .catch(e => console.warn('[reconnect] pull 失敗:', e));
                }
            } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
                scheduleReconnect();
            }
        });
}

// 最近刪除黑名單 — 防 race: 自己刪了之後，先前 upsert 的 echo 才到、會把剛刪的 row 復活
// (audit: 5s 太短, realtime 慢時刪掉的 row 會被 echo 復活 — 延長到 30s)
const recentlyDeleted = new Map();  // key=`${table}/${id}` → expireAt timestamp
const DELETE_BLACKLIST_MS = 30_000;
function markRecentlyDeleted(table, id) {
    recentlyDeleted.set(`${table}/${id}`, Date.now() + DELETE_BLACKLIST_MS);
}
function isRecentlyDeleted(table, id) {
    const expire = recentlyDeleted.get(`${table}/${id}`);
    if (!expire) return false;
    if (Date.now() > expire) {
        recentlyDeleted.delete(`${table}/${id}`);
        return false;
    }
    return true;
}

function handleRealtimeChange(payload) {
    const t = TABLES.find(x => x.key === payload.table);
    if (!t) return;
    const pkJs = t.pk === 'building_id' ? 'buildingId' : 'id';
    // P0-5: 確保陣列已初始化 (新表 INSERT 第一筆時)
    if (!Array.isArray(mockData[t.src])) mockData[t.src] = [];

    if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
        const converted = t.fromDb(payload.new);
        const id = converted[pkJs];
        // ⚠ 防復活: 最近 30s 內被本機刪過 → 不接受 INSERT/UPDATE echo
        if (isRecentlyDeleted(t.key, id)) {
            console.log(`[realtime] ${payload.eventType} ${t.key}/${id} 略過 (最近剛刪)`);
            return;
        }
        // 本機正在等待上傳的修改優先，避免另一台裝置的舊 echo 蓋掉尚未同步內容。
        if (!isOperationsReadOnly() && dirtyRows[t.src]?.has(id)) {
            console.log(`[realtime] ${payload.eventType} ${t.key}/${id} 略過 (本機尚待上傳)`);
            return;
        }
        // ⚠ Per-row echo check: 用 incoming.updated_at 比對本機這個 row 最近 push 的 updated_at
        //   通過 → 真的是別人改的 (或跨 tab 自己另開改的) → 套用 + re-render
        //   不通過 → 自家 echo → 靜默
        const isSelfEcho = isOwnRowEcho(t.key, id, payload.new.updated_at);
        const idx = mockData[t.src].findIndex(r => r[pkJs] === id);
        if (idx >= 0) {
            const existing = mockData[t.src][idx];
            if (payload.new.updated_at && existing.updatedAt === payload.new.updated_at) return;
            // ⚠ 純 updated_at 改動 (其他欄位都一樣) → 不算實質變動, 不 re-render
            //   (audit: cron job 批量改 updated_at 會推 N 萬 update event 浪費頻寬)
            const diffsBesidesUpdatedAt = Object.keys(converted).some(k => {
                if (k === 'updatedAt') return false;
                const a = existing[k], b = converted[k];
                if (a == null && b == null) return false;
                return JSON.stringify(a) !== JSON.stringify(b);
            });
            if (!diffsBesidesUpdatedAt) {
                // 只更新 updatedAt 自己, 不 fire data-changed
                mockData[t.src][idx] = { ...existing, updatedAt: converted.updatedAt };
                return;
            }
            mockData[t.src][idx] = { ...existing, ...converted };
        } else if (payload.eventType === 'INSERT') {
            mockData[t.src].push(converted);
        } else {
            console.log(`[realtime] UPDATE ${t.key}/${id} 略過 (本機無此筆)`);
            return;
        }
        console.log(`[realtime] ${payload.eventType} ${t.key}/${id}${isSelfEcho ? ' (self echo, silent)' : ''}`);
        // 自家 echo → 已套用但不 fire data-changed (省 re-render)
        if (isSelfEcho) {
            runMigration();
            return;
        }
    } else if (payload.eventType === 'DELETE') {
        const id = payload.old[t.pk];
        markRecentlyDeleted(t.key, id);
        const before = mockData[t.src]?.length || 0;
        mockData[t.src] = (mockData[t.src] || []).filter(r => r[pkJs] !== id);
        if (mockData[t.src].length === before) return;
        console.log(`[realtime] DELETE ${t.key}/${id}`);
        // DELETE 也要看是不是自家 (剛剛我們 store.delete 觸發 sync, 然後 echo 回來)
        if (isOwnEcho()) {
            runMigration();
            return;
        }
    }

    runMigration();
    window.dispatchEvent(new CustomEvent('bms:data-changed', { detail: { source: 'realtime', table: payload.table } }));
}

function stopRealtime() {
    // audit: 清掉 reconnect timer 避免關 tab 後還在等重連
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
    reconnectAttempt = 0;
    if (realtimeChannel) {
        supabase.removeChannel(realtimeChannel);
        realtimeChannel = null;
        state.realtimeConnected = false;
        emit();
    }
}

// === Bootstrap：開機呼叫，必拉完才回 ===
export async function bootstrap() {
    try {
        const pullResult = await pullAll({ mode: 'full', reason: 'bootstrap' });
        if (!pullResult?.success) {
            throw new Error(pullResult?.tableErrors?.map(e => `${e.table}: ${e.error}`).join('；') || '雲端資料未完整載入');
        }
        // pullAll 會保留 dirty journal 中的本機 row；確認雲端可讀後立刻補送。
        if (hasDirtyRows()) await pushAll();
        startRealtime();
        return { success: true };
    } catch (e) {
        // 某筆待上傳資料失敗時仍保持 Realtime，其他帳號的正常更新才能繼續進來。
        startRealtime();
        // 失敗時 caller 決定要 fallback 還是 retry
        return { success: false, error: e };
    }
}

// 清空本機快取重新同步 — 跑完 destructive SQL 後一鍵清，避免 stale localStorage 把刪除的資料 push 回 Supabase
// 包：移除 localStorage data 快照 + last-sync + 重整頁面 → 重新 bootstrap pull 拿真實狀態
export function clearLocalCacheAndReload() {
    try {
        localStorage.removeItem('bananas-pms-data-v1');
        localStorage.removeItem('pms-last-sync');
        localStorage.removeItem('bananas-bms-data-v1');  // 舊 key
        localStorage.removeItem('bms-last-sync');
        localStorage.removeItem('pms-dirty-rows-v1');
    } catch (e) {
        console.error('[sync] 清快取失敗:', e);
    }
    location.reload();
}
window.clearLocalCacheAndReload = clearLocalCacheAndReload;

// === 網路狀態監聽 ===
// 先補送 dirty journal，再拉雲端；pull 本身也會保留未上雲 row，避免離線修改遺失。
window.addEventListener('online', async () => {
    state.online = true;
    emit();
    console.log('[sync] 連線恢復');
    try {
        await reconcileDevices('online');
    } catch (e) {
        console.warn('[sync] 連線恢復後同步失敗:', e);
    }
});

// === 跨裝置 / 行動瀏覽器生命週期保護 ===
// 手機切背景先盡力 flush；電腦分頁重新回到前景時則主動補推本機修改、再拉雲端最新值。
let reconcileInFlight = null;
let lastReconcileAt = 0;
async function reconcileDevices(reason) {
    if (!navigator.onLine) return;
    if (!firstPullDone && reason !== 'online') return;
    if (reconcileInFlight) return reconcileInFlight;
    const now = Date.now();
    const foreground = reason === 'focus' || reason === 'visible';
    if (foreground && now - lastReconcileAt < FOREGROUND_RECONCILE_MIN_MS) return;
    lastReconcileAt = now;
    reconcileInFlight = (async () => {
        console.log(`[sync] 跨裝置重新核對 (${reason})`);
        // App 若在離線狀態啟動，恢復網路後要先完成首次 pull，才能安全補推本機資料。
        if (!firstPullDone) {
            await pullAll({ mode: 'full', reason });
            return;
        }
        if (hasDirtyRows()) await pushAll();
        // 即使 Realtime 顯示已連線，手機休眠／瀏覽器凍結期間仍可能漏掉事件。
        // 前景事件已做五分鐘節流，這裡保留一次輕量增量核對，確保跨帳號一致。
        const needsFullReconcile = Date.now() - lastFullPullAt >= FULL_RECONCILE_INTERVAL_MS;
        if (needsFullReconcile) {
            await pullAll({ mode: 'full', reason });
        } else {
            await pullAll({ mode: 'incremental', reason });
            if (Date.now() - lastContractFullPullAt >= CONTRACT_FULL_RECONCILE_INTERVAL_MS) {
                await pullAll({ mode: 'full', reason: `${reason}-contract-reconcile`, tableKeys: ['contracts'] });
            }
        }
        startRealtime();
    })().catch(e => {
        console.warn(`[sync] 跨裝置重新核對失敗 (${reason}):`, e);
    }).finally(() => { reconcileInFlight = null; });
    return reconcileInFlight;
}

function flushBeforeSuspend(reason) {
    if (!navigator.onLine || !firstPullDone || !hasDirtyRows()) return;
    clearTimeout(pushTimer);
    pushTimer = null;
    console.log(`[sync] 頁面即將暫停，立即補送 (${reason})`);
    void pushAll().catch(() => {});
}

document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushBeforeSuspend('hidden');
    else void reconcileDevices('visible');
});
window.addEventListener('focus', () => { void reconcileDevices('focus'); });
window.addEventListener('pageshow', () => { void reconcileDevices('pageshow'); });
window.addEventListener('pagehide', () => flushBeforeSuspend('pagehide'));
window.addEventListener('offline', () => {
    state.online = false;
    setStatus('offline');
    stopRealtime();
});

// === Sidebar 同步狀態指示燈 ===
function renderSyncIndicator() {
    const el = document.getElementById('syncIndicator');
    if (!el) return;
    const iconEl = el.querySelector('i');
    const labelEl = el.querySelector('.sync-label');

    Array.from(el.classList).filter(c => c.startsWith('status-')).forEach(c => el.classList.remove(c));

    const fmtTime = (iso) => iso ? new Date(iso).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' }) : '尚未';
    const live = state.realtimeConnected ? '🟢' : '';
    const config = {
        idle:    { icon: 'ph-cloud-check',       label: `${live} 已同步 ${fmtTime(state.lastSync)}` },
        pulling: { icon: 'ph-cloud-arrow-down',  label: '下載中…' },
        pushing: { icon: 'ph-cloud-arrow-up',    label: '上傳中…' },
        error:   { icon: 'ph-cloud-warning',     label: state.pendingChanges > 0 ? `待上傳 ${state.pendingChanges} 筆` : '同步錯誤' },
        offline: { icon: 'ph-cloud-slash',       label: '離線' }
    }[state.status] || { icon: 'ph-cloud', label: state.status };

    el.classList.add(`status-${state.status}`);
    iconEl.className = `ph ${config.icon}`;
    labelEl.textContent = config.label;
    el.title = state.error
        ? `錯誤：${state.error}`
        : `Realtime：${state.realtimeConnected ? '已連線' : '未連線'}\n待上傳：${state.pendingChanges || 0} 筆\n上次同步：${state.lastSync || '尚未'}\n點擊前往設定`;
}

function bindSyncIndicatorClick() {
    const el = document.getElementById('syncIndicator');
    if (!el || el.dataset.bound === '1') return;
    el.dataset.bound = '1';
    el.addEventListener('click', () => {
        window.location.hash = '#settings';
        setTimeout(() => {
            const tab = document.querySelector('[data-settings-tab="sync"]');
            if (tab) tab.click();
        }, 50);
    });
}

document.addEventListener('DOMContentLoaded', () => {
    renderSyncIndicator();
    bindSyncIndicatorClick();
});
listeners.add(renderSyncIndicator);

// === 暴露到 window ===
window.syncStatus = syncStatus;
window.pullFromSupabase = pullAll;
window.pushToSupabase = pushAll;

// === 對外: 強制全推 (所有 mockData 都當 dirty), 給「同步錯誤重試」按鈕 或 console 手動修復用 ===
window.forceFullPush = function() {
    console.log('[sync] forceFullPush: 標記所有 row 為 dirty, 下輪 push 會全推');
    // 對每張表: 把所有 mockData row 的 id 全部塞進 dirty set
    Object.keys(dirtyRows).forEach(src => {
        const rows = mockData[src] || [];
        const pkJs = src === 'contractTemplates' ? 'buildingId' : 'id';
        rows.forEach(r => {
            if (r?.[pkJs] != null) dirtyRows[src].add(r[pkJs]);
        });
        console.log(`  ${src}: +${rows.length} dirty`);
    });
    retryAttempt = 0;
    return pushAll();
};

console.log('[sync] 已就緒 (雲端優先 + Realtime)');
