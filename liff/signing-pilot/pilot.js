const LIFF_ID = '2010185822-G7D3N3Gw';
const CONTRACT_ID = 'C576';
const SUPABASE_KEY = 'sb_publishable__CepJC3ggYmoXBXSx0ETxA_0_RnWJCY';
const endpoint = document.querySelector('meta[name="signing-pilot-api"]').content;
const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@5.6.205/';
const byId = id => document.getElementById(id);
const consent = byId('consent');
const submit = byId('submit');
const pad = byId('signature');
const editor = byId('field-editor');
const input = byId('field-input');
const scroller = byId('contract-view');
const values = new Map();
const visited = new Set();
const pdfTasks = new Set();
const strokes = [];
let pointerId;
let pointCount = 0;
let activeField;
let lastField;
let fields = [];
let pageSize;
let contractHash = '';
let signedUrl = '';
let busy = false;
let pdfjs;
let contract;

async function requestPilot(action, payload = {}) {
    const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY },
        cache: 'no-store',
        body: JSON.stringify({ action, contractId: CONTRACT_ID, idToken: window.liff.getIDToken(), ...payload })
    });
    if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.message || '目前無法連接簽署測試，請稍後再試。');
    }
    return response;
}

function makeFieldButton(field) {
    const [left, top, width, height] = field.box;
    const [pageWidth, pageHeight] = pageSize;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'pdf-field';
    button.dataset.kind = field.kind;
    button.dataset.field = field.id;
    Object.assign(button.style, {
        left: (left / pageWidth) * 100 + '%',
        top: (top / pageHeight) * 100 + '%',
        width: (width / pageWidth) * 100 + '%',
        height: (height / pageHeight) * 100 + '%',
    });
    button.addEventListener('click', () => openEditor(field));
    showFieldValue(button, field);
    return button;
}

function showFieldValue(button, field) {
    const value = values.get(field.id);
    button.setAttribute('aria-label', field.label + (value ? '，已填寫' : field.required ? '，必填' : '，選填'));
    button.classList.toggle('completed', Boolean(value));
    button.replaceChildren();
    if (field.kind === 'signature') {
        if (!value) {
            button.textContent = '點此簽名';
            return;
        }
        const ns = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(ns, 'svg');
        svg.setAttribute('viewBox', '0 0 250 100');
        svg.setAttribute('aria-hidden', 'true');
        for (const stroke of value) {
            const line = document.createElementNS(ns, 'polyline');
            line.setAttribute('points', stroke.map(([x, y]) => [x * 250, y * 100].join(',')).join(' '));
            svg.append(line);
        }
        button.append(svg);
        return;
    }
    if (field.kind === 'date' && value) {
        value.split('-').forEach((part, index) => {
            const [start, end] = field.dateParts[index];
            const span = document.createElement('span');
            span.className = 'date-part';
            span.style.left = ((start - field.box[0]) / field.box[2]) * 100 + '%';
            span.style.width = ((end - start) / field.box[2]) * 100 + '%';
            span.textContent = part;
            button.append(span);
        });
        return;
    }
    button.textContent = value ?? (field.kind === 'date' ? '選擇日期' : '');
}

async function drawPdf(bytes, destination, { pageId, textDestination, editable = false }) {
    pdfjs ||= await import(PDFJS + 'legacy/build/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = PDFJS + 'legacy/build/pdf.worker.min.mjs';
    const task = pdfjs.getDocument({
        data: new Uint8Array(bytes),
        isEvalSupported: false,
        cMapUrl: PDFJS + 'cmaps/',
        cMapPacked: true,
        standardFontDataUrl: PDFJS + 'standard_fonts/'
    });
    pdfTasks.add(task);
    const pdf = await task.promise;
    const select = byId(pageId);
    let generation = 0;
    let activeRender;
    let renderedPage;
    let requestedPage;

    async function render(number) {
        if (number === renderedPage && number === requestedPage) return;
        requestedPage = number;
        select.value = String(number);
        const current = ++generation;
        activeRender?.cancel();
        const page = await pdf.getPage(number);
        if (current !== generation) return;
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(2.5, 1800 / Math.max(base.width, base.height)) });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        canvas.setAttribute('role', 'img');
        canvas.setAttribute('aria-label', '測試合約第 ' + number + ' 頁');

        try {
            activeRender = page.render({ canvas, viewport });
            await activeRender.promise;
            if (current !== generation) return;
            const buttons = editable ? fields.filter(field => field.page === number).map(makeFieldButton) : [];
            destination.replaceChildren(canvas, ...buttons);
            renderedPage = number;
            destination.closest('.paper-scroll')?.scrollTo({ top: 0, left: 0 });
            if (textDestination) {
                const text = await page.getTextContent();
                if (current === generation) textDestination.textContent = text.items.map(item => item.str + (item.hasEOL ? '\n' : '')).join('');
            }
        } catch (error) {
            if (error.name === 'RenderingCancelledException' || current !== generation) return;
            renderedPage = undefined;
            destination.textContent = '無法顯示這一頁，請切換頁碼重試。';
            throw error;
        }
    }

    select.replaceChildren(...Array.from({ length: pdf.numPages }, (_, index) => {
        const number = index + 1;
        return new Option(number + ' / ' + pdf.numPages, String(number));
    }));
    await render(1);
    byId(pageId + '-label').hidden = pdf.numPages < 2;
    select.onchange = () => { void render(Number(select.value)).catch(() => {}); };
    return { render };
}

function showStep(step) {
    for (const element of document.querySelectorAll('[data-step]')) {
        const name = element.dataset.step;
        byId(name).hidden = name !== step;
        if (name === step) element.setAttribute('aria-current', 'step');
        else element.removeAttribute('aria-current');
    }
    byId(step + '-title').focus({ preventScroll: true });
    window.scrollTo(0, 0);
}

function updateProgress() {
    const required = fields.filter(field => field.required);
    const count = required.filter(field => values.has(field.id)).length;
    byId('field-progress').textContent = '已完成 ' + count + ' / ' + required.length + ' 個必填欄位';
    byId('next-field').hidden = fields.every(field => visited.has(field.id) || values.has(field.id));
}

function taipeiDate() {
    const parts = new Intl.DateTimeFormat('en', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    const date = type => parts.find(part => part.type === type).value;
    return [date('year'), date('month'), date('day')].join('-');
}

function openEditor(field) {
    activeField = field;
    lastField = field;
    const signature = field.kind === 'signature';
    byId('field-title').textContent = field.label;
    byId('ink-editor').hidden = !signature;
    byId('text-editor').hidden = signature;
    input.disabled = signature;
    input.required = !signature && Boolean(field.required);
    input.type = ['date', 'tel', 'email'].includes(field.kind) ? field.kind : 'text';
    input.maxLength = field.max ?? 10;
    input.value = signature ? '' : values.get(field.id) ?? (field.kind === 'date' ? taipeiDate() : '');
    byId('field-hint').textContent = field.required ? '必填' : '選填';
    byId('field-save').textContent = signature ? '將簽名填入合約' : '填入合約';
    strokes.splice(0, strokes.length, ...(signature ? structuredClone(values.get(field.id) ?? []) : []));
    pointCount = strokes.reduce((sum, stroke) => sum + stroke.length, 0);
    pointerId = undefined;
    byId('field-save').disabled = signature && !pointCount;
    editor.showModal();
    if (signature) paintSignature();
    else input.focus();
}

async function locateField(field) {
    try {
        await contract.render(field.page);
        const button = byId('contract-sheet').querySelector('[data-field="' + field.id + '"]');
        if (!button) return;
        const rect = button.getBoundingClientRect();
        const parent = scroller.getBoundingClientRect();
        scroller.scrollTo({
            top: scroller.scrollTop + rect.top - parent.top - (parent.height - rect.height) / 2,
            left: scroller.scrollLeft + rect.left - parent.left - (parent.width - rect.width) / 2
        });
        button.focus({ preventScroll: true });
        openEditor(field);
    } catch {
        byId('field-progress').textContent = '無法開啟欄位，請切換頁碼後再試。';
    }
}

function paintSignature() {
    const rect = pad.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 3);
    const width = Math.round(rect.width * ratio);
    const height = Math.round(rect.height * ratio);
    if (pad.width !== width) pad.width = width;
    if (pad.height !== height) pad.height = height;
    const ctx = pad.getContext('2d');
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);
    ctx.strokeStyle = '#142631';
    ctx.lineWidth = 2.3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const stroke of strokes) {
        ctx.beginPath();
        stroke.forEach(([x, y], index) => {
            if (index === 0) ctx.moveTo(x * rect.width, y * rect.height);
            else ctx.lineTo(x * rect.width, y * rect.height);
        });
        ctx.stroke();
    }
}

function appendPoint(event) {
    if (pointCount >= 1000) return;
    const rect = pad.getBoundingClientRect();
    const scale = value => Math.round(Math.max(0, Math.min(1, value)) * 10000) / 10000;
    const point = [scale((event.clientX - rect.left) / rect.width), scale((event.clientY - rect.top) / rect.height)];
    const stroke = strokes.at(-1);
    const previous = stroke.at(-1);
    if (previous && Math.hypot(previous[0] - point[0], previous[1] - point[1]) < .008) return;
    stroke.push(point);
    pointCount++;
    paintSignature();
}

pad.addEventListener('pointerdown', event => {
    if (pointerId != null || event.button !== 0 || strokes.length >= 40 || pointCount >= 998) return;
    pointerId = event.pointerId;
    pad.setPointerCapture(pointerId);
    strokes.push([]);
    byId('field-save').disabled = true;
    appendPoint(event);
});
pad.addEventListener('pointermove', event => {
    if (event.pointerId === pointerId) appendPoint(event);
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    pad.addEventListener(type, event => {
        if (event.pointerId !== pointerId) return;
        if (type === 'pointerup') appendPoint(event);
        pointerId = undefined;
        if (strokes.at(-1).length < 2) pointCount -= strokes.pop().length;
        byId('field-save').disabled = !pointCount;
    });
}
window.addEventListener('resize', paintSignature);
byId('clear').addEventListener('click', () => {
    if (pointerId != null) return;
    strokes.length = 0;
    pointCount = 0;
    paintSignature();
    byId('field-save').disabled = true;
});
byId('field-cancel').addEventListener('click', () => editor.close());
byId('field-form').addEventListener('submit', event => {
    event.preventDefault();
    const field = activeField;
    if (!field || byId('field-save').disabled || pointerId != null) return;
    const value = field.kind === 'signature' ? structuredClone(strokes) : input.value.trim();
    if (value) values.set(field.id, value);
    else values.delete(field.id);
    visited.add(field.id);
    const button = byId('contract-sheet').querySelector('[data-field="' + field.id + '"]');
    if (button) showFieldValue(button, field);
    consent.checked = false;
    submit.disabled = true;
    updateProgress();
    editor.close();
});
editor.addEventListener('close', () => {
    activeField = undefined;
    input.value = '';
    strokes.length = 0;
});
byId('zoom').addEventListener('click', event => {
    const enlarged = byId('contract-sheet').classList.toggle('enlarged');
    event.currentTarget.textContent = enlarged ? '還原寬度' : '放大查看';
    event.currentTarget.setAttribute('aria-pressed', String(enlarged));
});
byId('next-field').addEventListener('click', () => {
    if (editor.open) return;
    const index = fields.indexOf(lastField) + 1;
    const next = [...fields.slice(index), ...fields.slice(0, index)].find(field => !visited.has(field.id) && !values.has(field.id));
    if (next) void locateField(next);
});
byId('start').addEventListener('click', () => {
    const missing = fields.find(field => field.required && !values.has(field.id));
    if (missing) {
        void locateField(missing);
        return;
    }
    byId('review-summary').textContent = 'C576 · 已填寫 ' + fields.filter(field => field.kind !== 'signature' && values.has(field.id)).length + ' 個資料與日期欄位、3 處簽名';
    byId('submit-status').hidden = true;
    showStep('sign');
});
byId('back').addEventListener('click', () => {
    if (!busy) showStep('review');
});
consent.addEventListener('change', () => { submit.disabled = busy || !consent.checked; });
submit.addEventListener('click', async () => {
    if (submit.disabled) return;
    const status = byId('submit-status');
    busy = true;
    submit.disabled = true;
    status.hidden = false;
    status.textContent = '正在產生簽署副本…';
    try {
        const response = await requestPilot('sign-form', { hash: contractHash, consent: consent.checked, values: Object.fromEntries(values) });
        const pdf = await response.blob();
        signedUrl = URL.createObjectURL(pdf);
        byId('download').href = signedUrl;
        byId('open-copy').href = signedUrl;
        showStep('done');
        status.hidden = true;
        try {
            await drawPdf(await pdf.arrayBuffer(), byId('signed-view'), { pageId: 'signed-page' });
        } catch {
            byId('signed-view').hidden = true;
        }
        values.clear();
        byId('contract-sheet').replaceChildren();
    } catch (error) {
        status.textContent = error.message || '暫時無法產生副本，請稍後重試。';
    } finally {
        busy = false;
        submit.disabled = !consent.checked;
    }
});
window.addEventListener('pagehide', event => {
    if (event.persisted) return;
    if (signedUrl) URL.revokeObjectURL(signedUrl);
    for (const task of pdfTasks) void task.destroy().catch(() => {});
});

async function startPilot() {
    const status = byId('access-status');
    const retry = byId('access-retry');
    status.textContent = '正在確認測試權限…';
    retry.hidden = true;
    try {
        if (!window.liff) throw new Error('暫時無法連線 LINE，請重新開啟連結。');
        await window.liff.init({ liffId: LIFF_ID });
        if (!window.liff.isLoggedIn()) {
            window.liff.login({ redirectUri: new URL('/liff/signing-pilot/', location.origin).href });
            return;
        }
        const response = await requestPilot('review-form');
        contractHash = response.headers.get('X-Contract-SHA256') || '';
        const layoutHeader = response.headers.get('X-Pilot-Layout');
        if (!contractHash || !layoutHeader) throw new Error('暫時無法確認合約版型，請重試。');
        ({ fields, pageSize } = JSON.parse(decodeURIComponent(layoutHeader)));
        contract = await drawPdf(await response.arrayBuffer(), byId('contract-sheet'), {
            pageId: 'contract-page', textDestination: byId('contract-text'), editable: true
        });
        byId('access').hidden = true;
        byId('flow').hidden = false;
        updateProgress();
        showStep('review');
    } catch (error) {
        status.textContent = error.message || '暫時無法開啟簽署測試。';
        retry.hidden = false;
    }
}

byId('access-retry').addEventListener('click', () => location.reload());
void startPilot();
