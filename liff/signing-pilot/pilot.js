const LIFF_ID = '2010185822-G7D3N3Gw';
const CONTRACT_ID = 'C576';
const SUPABASE_KEY = 'sb_publishable__CepJC3ggYmoXBXSx0ETxA_0_RnWJCY';
const endpoint = document.querySelector('meta[name="signing-pilot-api"]').content;
const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@5.6.205/';
const byId = id => document.getElementById(id);
const consent = byId('consent');
const submit = byId('submit');
const pad = byId('signature');
const strokes = [];
let pointerId;
let pointCount = 0;
let contractHash = '';
let signedUrl = '';
let busy = false;
let pdfjs;
let chosePaper = false;
const pdfTasks = new Set();

async function requestPilot(action, values = {}) {
    const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY },
        cache: 'no-store',
        body: JSON.stringify({ action, contractId: CONTRACT_ID, idToken: window.liff.getIDToken(), ...values })
    });
    if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.message || '目前無法連接簽署測試，請稍後再試。');
    }
    return response;
}

async function drawPdf(bytes, destination, { pageId, textDestination, showLast = false }) {
    pdfjs ||= await import(`${PDFJS}legacy/build/pdf.min.mjs`);
    pdfjs.GlobalWorkerOptions.workerSrc = `${PDFJS}legacy/build/pdf.worker.min.mjs`;
    const task = pdfjs.getDocument({
        data: new Uint8Array(bytes),
        isEvalSupported: false,
        cMapUrl: `${PDFJS}cmaps/`,
        cMapPacked: true,
        standardFontDataUrl: `${PDFJS}standard_fonts/`
    });
    pdfTasks.add(task);
    const pdf = await task.promise;
    const select = byId(pageId);
    const label = byId(`${pageId}-label`);
    let generation = 0;
    let activeRender;

    async function render(number) {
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
        canvas.setAttribute('aria-label', `測試合約第 ${number} 頁`);
        activeRender = page.render({ canvas, viewport });
        await activeRender.promise;
        if (current !== generation) return;
        destination.replaceChildren(canvas);
        const scroller = destination.closest('.paper-scroll');
        scroller?.scrollTo({ top: 0, left: 0 });
        if (textDestination) {
            const text = await page.getTextContent();
            if (current === generation) {
                textDestination.textContent = text.items.map(item => item.str + (item.hasEOL ? '\n' : '')).join('');
            }
        }
    }

    const initial = showLast ? pdf.numPages : 1;
    select.replaceChildren(...Array.from({ length: pdf.numPages }, (_, index) => {
        const number = index + 1;
        return new Option(`${number} / ${pdf.numPages}`, String(number));
    }));
    select.value = String(initial);
    await render(initial);
    label.hidden = pdf.numPages < 2;
    select.onchange = () => {
        void render(Number(select.value)).catch(error => {
            if (error.name === 'RenderingCancelledException') return;
            destination.textContent = '無法顯示這一頁，請切換頁碼重試。';
        });
    };
}

function showStep(step) {
    for (const element of document.querySelectorAll('[data-step]')) {
        const name = element.dataset.step;
        byId(name).hidden = name !== step;
        if (name === step) element.setAttribute('aria-current', 'step');
        else element.removeAttribute('aria-current');
    }
    byId(`${step}-title`).focus({ preventScroll: true });
    window.scrollTo(0, 0);
}

function paintSignature() {
    const rect = pad.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 3);
    pad.width = Math.round(rect.width * ratio);
    pad.height = Math.round(rect.height * ratio);
    const ctx = pad.getContext('2d');
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.strokeStyle = '#252923';
    ctx.lineWidth = 2.3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const stroke of strokes) {
        ctx.beginPath();
        stroke.forEach(([x, y], i) => {
            if (i === 0) ctx.moveTo(x * rect.width, y * rect.height);
            else ctx.lineTo(x * rect.width, y * rect.height);
        });
        ctx.stroke();
    }
}

function updateSubmit() {
    const hasInk = strokes.some(stroke => stroke.some((point, i) => {
        const previous = stroke[i - 1];
        return previous && Math.hypot(previous[0] - point[0], previous[1] - point[1]) >= .008;
    }));
    submit.disabled = busy || !consent.checked || !hasInk;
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
    if (busy || pointerId != null || event.button !== 0 || strokes.length >= 40 || pointCount >= 998) return;
    pointerId = event.pointerId;
    pad.setPointerCapture(pointerId);
    strokes.push([]);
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
        updateSubmit();
    });
}
window.addEventListener('resize', paintSignature);
consent.addEventListener('change', updateSubmit);
byId('clear').addEventListener('click', () => {
    if (busy || pointerId != null) return;
    strokes.length = 0;
    pointCount = 0;
    paintSignature();
    updateSubmit();
});
byId('zoom').addEventListener('click', event => {
    const enlarged = byId('contract-sheet').classList.toggle('enlarged');
    event.currentTarget.textContent = enlarged ? '還原寬度' : '放大查看';
    event.currentTarget.setAttribute('aria-pressed', String(enlarged));
});
byId('paper-choice').addEventListener('click', event => {
    chosePaper = !chosePaper;
    byId('paper-message').hidden = !chosePaper;
    byId('start').disabled = chosePaper;
    event.currentTarget.textContent = chosePaper ? '改用電子方式' : '我想用紙本簽署';
});
byId('start').addEventListener('click', () => {
    if (chosePaper || !contractHash) return;
    showStep('sign');
    paintSignature();
});
byId('back').addEventListener('click', () => {
    if (!busy) showStep('review');
});
submit.addEventListener('click', async () => {
    if (submit.disabled || pointerId != null) return;
    const status = byId('submit-status');
    busy = true;
    updateSubmit();
    status.hidden = false;
    status.textContent = '正在產生簽署副本…';
    try {
        const response = await requestPilot('sign', { hash: contractHash, consent: consent.checked, strokes });
        const pdf = await response.blob();
        signedUrl = URL.createObjectURL(pdf);
        byId('download').href = signedUrl;
        byId('open-copy').href = signedUrl;
        showStep('done');
        status.hidden = true;
        try {
            await drawPdf(await pdf.arrayBuffer(), byId('signed-view'), { pageId: 'signed-page', showLast: true });
        } catch {
            byId('signed-view').hidden = true;
        }
    } catch (error) {
        status.textContent = error.message || '暫時無法產生副本，請稍後重試。';
    } finally {
        busy = false;
        updateSubmit();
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
        const response = await requestPilot('review');
        contractHash = response.headers.get('X-Contract-SHA256') || '';
        if (!contractHash) throw new Error('暫時無法確認合約版本，請重試。');
        await drawPdf(await response.arrayBuffer(), byId('contract-sheet'), {
            pageId: 'contract-page', textDestination: byId('contract-text')
        });
        byId('access').hidden = true;
        byId('flow').hidden = false;
        showStep('review');
    } catch (error) {
        status.textContent = error.message || '暫時無法開啟簽署測試。';
        retry.hidden = false;
    }
}

byId('access-retry').addEventListener('click', () => location.reload());
void startPilot();
