import { currentLanguage, fieldLabel, setLanguage, translate, writeLabel, writeText } from './pilot-copy.js?v=bilingual-signing';

const LIFF_ID = '2010185822-G7D3N3Gw';
const CONTRACT_ID = 'C576';
const invite = new URLSearchParams(location.search).get('invite');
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
const hasTouchEvents = 'ontouchstart' in window;
const SIGNATURE_POINT_LIMIT = 1000;
const SIGNATURE_STROKE_LIMIT = 40;
let activeStroke;
let pointCount = 0;
let hasSignatureInk = false;
let lockedScrollY;
let signatureAspect;
let activeField;
let lastField;
let fields = [];
let pageSize;
let contractHash = '';
let leaseNumber = CONTRACT_ID;
let busy = false;
let pdfjs;
let contract;
let preview;

class PilotError extends Error {
    constructor(key, ...args) {
        super(key);
        this.key = key;
        this.args = args;
    }
}

function showError(node, error, fallback) {
    if (error instanceof PilotError) writeText(node, error.key, ...error.args);
    else writeText(node, fallback);
}

async function requestPilot(action, payload = {}) {
    const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY },
        cache: 'no-store',
        body: JSON.stringify({ action, ...(invite === null ? { contractId: CONTRACT_ID } : { inviteId: invite }), idToken: window.liff.getIDToken(), ...payload })
    });
    if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new PilotError('serverError', body.message, body.messageEn);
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
    const status = value ? 'filled' : field.required ? 'required' : 'optional';
    button.setAttribute('aria-label', fieldLabel(field) + (currentLanguage() === 'en' ? ', ' : '，') + translate(status));
    button.classList.toggle('completed', Boolean(value));
    button.replaceChildren();
    if (field.kind === 'signature') {
        if (!value) {
            button.textContent = translate('tapToSign');
            return;
        }
        const ns = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(ns, 'svg');
        const points = value.strokes.flat();
        const xs = points.map(([x]) => x * value.aspect);
        const ys = points.map(([, y]) => y);
        const left = Math.min(...xs);
        const right = Math.max(...xs);
        const top = Math.min(...ys);
        const bottom = Math.max(...ys);
        const width = Math.max(0.015, right - left);
        const height = Math.max(0.015, bottom - top);
        svg.setAttribute('viewBox', [(left + right - width) / 2, (top + bottom - height) / 2, width, height].join(' '));
        svg.setAttribute('preserveAspectRatio', 'xMinYMax meet');
        svg.setAttribute('aria-hidden', 'true');
        for (const stroke of value.strokes) {
            const line = document.createElementNS(ns, 'polyline');
            line.setAttribute('points', stroke.map(([x, y]) => [x * value.aspect, y].join(',')).join(' '));
            line.setAttribute('vector-effect', 'non-scaling-stroke');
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
    button.textContent = value ?? (field.kind === 'date' ? translate('pickDate') : '');
}

async function drawPdf(bytes, destination, { pageId, editable = false }) {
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
    const navigation = byId(pageId);
    const previous = navigation.querySelector('[data-page="previous"]');
    const next = navigation.querySelector('[data-page="next"]');
    const count = navigation.querySelector('[data-page="count"]');
    let generation = 0;
    let activeRender;
    let renderedPage;
    let requestedPage;

    async function render(number) {
        if (number === renderedPage && number === requestedPage) return;
        requestedPage = number;
        const current = ++generation;
        activeRender?.cancel();
        previous.disabled = next.disabled = true;
        try {
            const page = await pdf.getPage(number);
            if (current !== generation) return;
            const base = page.getViewport({ scale: 1 });
            const viewport = page.getViewport({ scale: Math.min(2.5, 1800 / Math.max(base.width, base.height)) });
            const canvas = document.createElement('canvas');
            canvas.width = Math.ceil(viewport.width);
            canvas.height = Math.ceil(viewport.height);
            canvas.setAttribute('role', 'img');
            writeLabel(canvas, 'pageNumber', number);
            activeRender = page.render({ canvas, viewport });
            await activeRender.promise;
            if (current !== generation) return;
            const buttons = editable ? fields.filter(field => field.page === number).map(makeFieldButton) : [];
            destination.replaceChildren(canvas, ...buttons);
            renderedPage = number;
            destination.closest('.paper-scroll')?.scrollTo({ top: 0, left: 0 });
        } catch (error) {
            if (error.name === 'RenderingCancelledException' || current !== generation) return;
            renderedPage = undefined;
            const errorMessage = document.createElement('p');
            writeText(errorMessage, 'pageFailed');
            destination.replaceChildren(errorMessage);
            throw error;
        } finally {
            if (current === generation) {
                count.textContent = number + ' / ' + pdf.numPages;
                previous.disabled = number <= 1;
                next.disabled = number >= pdf.numPages;
            }
        }
    }

    await render(1);
    navigation.hidden = pdf.numPages < 2;
    previous.onclick = () => { void render(requestedPage - 1).catch(() => {}); };
    next.onclick = () => { void render(requestedPage + 1).catch(() => {}); };
    return {
        render,
        isOnPage: page => page === renderedPage && page === requestedPage,
        dispose() {
            generation++;
            activeRender?.cancel();
            previous.onclick = next.onclick = null;
            navigation.hidden = true;
            destination.replaceChildren();
            pdfTasks.delete(task);
            void task.destroy().catch(() => {});
        },
    };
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
    writeText(byId('field-progress'), 'fieldProgress', count, required.length);
    byId('next-field').hidden = fields.every(field => visited.has(field.id) || values.has(field.id));
}

function taipeiDate() {
    const parts = new Intl.DateTimeFormat('en', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    const date = type => parts.find(part => part.type === type).value;
    return [date('year'), date('month'), date('day')].join('-');
}

function openEditor(field) {
    if (busy) return;
    activeField = field;
    lastField = field;
    const signature = field.kind === 'signature';
    const value = values.get(field.id);
    editor.classList.toggle('signature-editor', signature);
    byId('field-title').textContent = fieldLabel(field);
    byId('ink-editor').hidden = !signature;
    byId('text-editor').hidden = signature;
    input.disabled = signature;
    input.required = !signature && Boolean(field.required);
    input.type = ['date', 'tel', 'email'].includes(field.kind) ? field.kind : 'text';
    input.maxLength = field.max ?? 10;
    input.value = signature ? '' : value ?? (field.kind === 'date' ? taipeiDate() : '');
    input.setCustomValidity('');
    writeText(byId('field-hint'), field.required ? 'required' : 'optional');
    writeText(byId('field-save'), signature ? 'saveSignature' : 'save');
    strokes.splice(0, strokes.length, ...(signature ? structuredClone(value?.strokes ?? []) : []));
    signatureAspect = signature ? value?.aspect : undefined;
    pointCount = strokes.reduce((sum, stroke) => sum + stroke.length, 0);
    hasSignatureInk = Boolean(signature && value);
    activeStroke = undefined;
    byId('field-next').hidden = !fields[fields.indexOf(field) + 1];
    setFieldActions(signature && !hasSignatureInk);
    lockSignatureScroll(signature);
    if (!editor.open) editor.showModal();
    if (signature) {
        byId('field-cancel').focus({ preventScroll: true });
        paintSignature();
    } else input.focus();
}

async function locateField(field) {
    if (busy) return;
    const replacing = editor.open ? activeField : undefined;
    try {
        if (!contract.isOnPage(field.page)) {
            if (replacing) setFieldActions(true);
            await contract.render(field.page);
            if (replacing && (!editor.open || activeField !== replacing)) return;
        }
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
        if (replacing && editor.open && activeField === replacing) setFieldActions(false);
        writeText(byId('field-progress'), 'fieldFailed');
    }
}

function setFieldActions(disabled) {
    byId('field-save').disabled = byId('field-next').disabled = disabled;
}

function lockSignatureScroll(locked) {
    const root = document.documentElement;
    if (locked && lockedScrollY === undefined) {
        lockedScrollY = window.scrollY;
        root.style.setProperty('--signature-scroll-top', `${-lockedScrollY}px`);
        root.classList.add('signature-scroll-locked');
    } else if (!locked && lockedScrollY !== undefined) {
        const scrollY = lockedScrollY;
        lockedScrollY = undefined;
        root.classList.remove('signature-scroll-locked');
        root.style.removeProperty('--signature-scroll-top');
        window.scrollTo(0, scrollY);
    }
}

function signatureFrame(rect) {
    signatureAspect ??= rect.width / rect.height;
    const height = Math.min(rect.height, rect.width / signatureAspect);
    const width = height * signatureAspect;
    return { width, height, x: (rect.width - width) / 2, y: (rect.height - height) / 2 };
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
    ctx.fillStyle = ctx.strokeStyle;
    ctx.lineWidth = 2.3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const frame = signatureFrame(rect);
    for (const stroke of strokes) {
        ctx.beginPath();
        if (stroke.length === 1) {
            const [[x, y]] = stroke;
            ctx.arc(frame.x + x * frame.width, frame.y + y * frame.height, ctx.lineWidth / 2, 0, Math.PI * 2);
            ctx.fill();
            continue;
        }
        stroke.forEach(([x, y], index) => {
            if (index === 0) ctx.moveTo(frame.x + x * frame.width, frame.y + y * frame.height);
            else ctx.lineTo(frame.x + x * frame.width, frame.y + y * frame.height);
        });
        ctx.stroke();
    }
}

let paintFrame = 0;
function scheduleSignaturePaint() {
    if (paintFrame) return;
    paintFrame = requestAnimationFrame(() => {
        paintFrame = 0;
        paintSignature();
    });
}

function appendPoint(event, final = false) {
    if (pointCount >= SIGNATURE_POINT_LIMIT) return;
    const rect = pad.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const frame = signatureFrame(rect);
    const scale = value => Math.round(Math.max(0, Math.min(1, value)) * 10000) / 10000;
    const point = [scale((event.clientX - rect.left - frame.x) / frame.width), scale((event.clientY - rect.top - frame.y) / frame.height)];
    const stroke = strokes.at(-1);
    const previous = stroke.at(-1);
    if (previous) {
        const distance = Math.hypot(previous[0] - point[0], previous[1] - point[1]);
        if (!distance || (!final && distance < .008)) return;
        if (distance >= .008) hasSignatureInk = true;
    }
    stroke.push(point);
    pointCount++;
    scheduleSignaturePaint();
}

function startStroke(source, id, point) {
    if (!editor.open || activeField?.kind !== 'signature' || activeStroke
        || strokes.length >= SIGNATURE_STROKE_LIMIT || pointCount > SIGNATURE_POINT_LIMIT - 2) return false;
    activeStroke = { source, id };
    strokes.push([]);
    setFieldActions(true);
    appendPoint(point);
    return true;
}

function finishStroke(point) {
    if (point) appendPoint(point, true);
    activeStroke = undefined;
    const last = strokes.at(-1);
    if (point && last.length === 1) {
        // 點筆用極短的圓頭線保留，沿用 PDF 所需的兩點格式。
        const [[x, y]] = last;
        last.push([x < .999 ? x + .001 : x - .001, y]);
        pointCount++;
    } else if (last.length < 2) {
        pointCount -= strokes.pop().length;
    }
    scheduleSignaturePaint();
    setFieldActions(!hasSignatureInk);
}

pad.addEventListener('pointerdown', event => {
    if ((event.pointerType === 'touch' && hasTouchEvents) || event.button !== 0) return;
    if (startStroke('pointer', event.pointerId, event)) pad.setPointerCapture(event.pointerId);
});
pad.addEventListener('pointermove', event => {
    if (activeStroke?.source === 'pointer' && activeStroke.id === event.pointerId) appendPoint(event);
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    pad.addEventListener(type, event => {
        if (activeStroke?.source !== 'pointer' || activeStroke.id !== event.pointerId) return;
        finishStroke(type === 'pointerup' ? event : null);
    });
}

// 直接追蹤每次觸碰的 identifier，並在瀏覽器接管手勢前禁止捲動。
pad.addEventListener('touchstart', event => {
    if (event.cancelable) event.preventDefault();
    const touch = event.changedTouches[0];
    if (touch) startStroke('touch', touch.identifier, touch);
}, { passive: false });
byId('ink-editor').addEventListener('touchmove', event => {
    if (event.cancelable) event.preventDefault();
    if (activeStroke?.source !== 'touch') return;
    const touch = Array.from(event.changedTouches).find(point => point.identifier === activeStroke.id);
    if (touch) appendPoint(touch);
}, { passive: false });
for (const type of ['touchend', 'touchcancel']) {
    pad.addEventListener(type, event => {
        if (activeStroke?.source !== 'touch') return;
        const touch = Array.from(event.changedTouches).find(point => point.identifier === activeStroke.id);
        if (touch) finishStroke(type === 'touchend' ? touch : null);
    });
}
window.addEventListener('resize', paintSignature);
byId('clear').addEventListener('click', () => {
    if (activeStroke) return;
    strokes.length = 0;
    pointCount = 0;
    hasSignatureInk = false;
    signatureAspect = undefined;
    paintSignature();
    setFieldActions(true);
});
byId('field-cancel').addEventListener('click', () => editor.close());
input.addEventListener('input', () => input.setCustomValidity(''));
byId('field-form').addEventListener('submit', event => {
    event.preventDefault();
    const field = activeField;
    if (!field || byId('field-save').disabled || activeStroke) return;
    const value = field.kind === 'signature' ? { aspect: signatureAspect, strokes: structuredClone(strokes) } : input.value.trim();
    if (field.kind !== 'signature') {
        input.setCustomValidity('');
        if ((!value && field.required) || !input.validity.valid) {
            const issue = !value && field.required ? 'missingValue' : input.validity.typeMismatch ? 'invalidEmail' : 'invalidValue';
            input.setCustomValidity(translate(issue));
            input.reportValidity();
            return;
        }
    }
    if (value) values.set(field.id, value);
    else values.delete(field.id);
    visited.add(field.id);
    const button = byId('contract-sheet').querySelector('[data-field="' + field.id + '"]');
    if (button) showFieldValue(button, field);
    consent.checked = false;
    submit.disabled = true;
    updateProgress();
    const next = fields[fields.indexOf(field) + 1];
    if (event.submitter === byId('field-next') && next) void locateField(next);
    else editor.close();
});
editor.addEventListener('close', () => {
    if (editor.open) return;
    lockSignatureScroll(false);
    activeStroke = undefined;
    activeField = undefined;
    input.value = '';
    strokes.length = 0;
});
for (const [buttonId, sheetId] of [['zoom', 'contract-sheet'], ['preview-zoom', 'preview-view']]) {
    byId(buttonId).addEventListener('click', event => {
        const enlarged = byId(sheetId).classList.toggle('enlarged');
        writeText(event.currentTarget, enlarged ? 'zoomOut' : 'zoomIn');
        event.currentTarget.setAttribute('aria-pressed', String(enlarged));
    });
}
byId('next-field').addEventListener('click', () => {
    if (editor.open) return;
    const index = fields.indexOf(lastField) + 1;
    const next = [...fields.slice(index), ...fields.slice(0, index)].find(field => !visited.has(field.id) && !values.has(field.id));
    if (next) void locateField(next);
});
byId('start').addEventListener('click', async () => {
    if (busy) return;
    const missing = fields.find(field => field.required && !values.has(field.id));
    if (missing) {
        void locateField(missing);
        return;
    }
    busy = true;
    byId('start').disabled = true;
    writeText(byId('field-progress'), 'loadingPreview');
    try {
        const response = await requestPilot('preview-form', { hash: contractHash, values: Object.fromEntries(values) });
        const hash = response.headers.get('X-Pilot-Preview-SHA256');
        if (!hash) throw new PilotError('badPreview');
        const pdf = await response.blob();
        const view = await drawPdf(await pdf.arrayBuffer(), byId('preview-view'), { pageId: 'preview-page' });
        preview = { hash, pdf, view };
        byId('submit-status').hidden = true;
        updateProgress();
        showStep('sign');
    } catch (error) {
        showError(byId('field-progress'), error, 'previewFailed');
    } finally {
        busy = false;
        byId('start').disabled = false;
    }
});
byId('back').addEventListener('click', () => {
    if (busy) return;
    preview?.view.dispose();
    preview = undefined;
    consent.checked = false;
    submit.disabled = true;
    showStep('review');
});
consent.addEventListener('change', () => { submit.disabled = busy || !consent.checked; });
submit.addEventListener('click', async () => {
    if (submit.disabled || !preview) return;
    const status = byId('submit-status');
    busy = true;
    submit.disabled = true;
    status.hidden = false;
    writeText(status, 'savingPdf');
    try {
        const response = await requestPilot('sign-form', {
            hash: contractHash, previewHash: preview.hash, consent: consent.checked, values: Object.fromEntries(values)
        });
        const { url } = await response.json();
        status.hidden = true;
        await showSubmittedCopy(url, () => preview.pdf.arrayBuffer());
        preview.view.dispose();
        preview = undefined;
        values.clear();
        contract.dispose();
    } catch (error) {
        showError(status, error, 'saveFailed');
    } finally {
        busy = false;
        submit.disabled = !consent.checked;
    }
});
window.addEventListener('pagehide', event => {
    if (event.persisted) return;
    for (const task of pdfTasks) void task.destroy().catch(() => {});
});

function downloadUrl(url, filename) {
    const link = new URL(url);
    link.searchParams.set('download', filename);
    return link.href;
}

async function showSubmittedCopy(url, readBytes) {
    byId('download').href = downloadUrl(url, invite === null ? 'C576-test-signed.pdf' : `${leaseNumber}-signed.pdf`);
    byId('open-copy').href = url;
    byId('access').hidden = true;
    byId('flow').hidden = false;
    showStep('done');
    const viewer = byId('signed-view');
    try {
        await drawPdf(await readBytes(), viewer, { pageId: 'signed-page' });
    } catch {
        viewer.hidden = true;
    }
}

async function startPilot() {
    const status = byId('access-status');
    const retry = byId('access-retry');
    writeText(status, 'verifying');
    retry.hidden = true;
    try {
        if (!window.liff) throw new PilotError('lineUnavailable');
        await window.liff.init({ liffId: LIFF_ID });
        if (!window.liff.isLoggedIn()) {
            const redirect = new URL('/liff/signing-pilot/', location.origin);
            if (invite !== null) redirect.searchParams.set('invite', invite);
            window.liff.login({ redirectUri: redirect.href });
            return;
        }
        const response = await requestPilot('review-form');
        if (invite !== null) {
            leaseNumber = response.headers.get('X-Signing-Contract');
            if (!leaseNumber) throw new PilotError('layoutUnavailable');
            writeText(byId('lease-caption'), 'contractCaption', leaseNumber);
            if (response.headers.get('X-Signing-Result') === 'submitted') {
                const signedUrl = response.headers.get('X-Signed-PDF-URL');
                if (!signedUrl) throw new PilotError('layoutUnavailable');
                await showSubmittedCopy(signedUrl, () => response.arrayBuffer());
                return;
            }
        }
        contractHash = response.headers.get('X-Contract-SHA256') || '';
        const layoutHeader = response.headers.get('X-Pilot-Layout');
        if (!contractHash || !layoutHeader) throw new PilotError('layoutUnavailable');
        ({ fields, pageSize } = JSON.parse(decodeURIComponent(layoutHeader)));
        const printUrl = response.headers.get('X-Pilot-Print-URL');
        byId('print-copy').href = downloadUrl(printUrl, invite === null ? 'C576-test-print.pdf' : `${leaseNumber}-print.pdf`);
        contract = await drawPdf(await response.arrayBuffer(), byId('contract-sheet'), {
            pageId: 'contract-page', editable: true
        });
        byId('access').hidden = true;
        byId('flow').hidden = false;
        updateProgress();
        showStep('review');
    } catch (error) {
        showError(status, error, 'accessFailed');
        retry.hidden = false;
    }
}

byId('access-retry').addEventListener('click', () => location.reload());
for (const button of document.querySelectorAll('[data-language]')) {
    button.addEventListener('click', () => {
        setLanguage(button.dataset.language);
        for (const target of document.querySelectorAll('[data-field]')) {
            const field = fields.find(candidate => candidate.id === target.dataset.field);
            if (field) showFieldValue(target, field);
        }
    });
}
setLanguage(currentLanguage());
void startPilot();
