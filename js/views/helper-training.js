import { supabase } from '../supabase.js';

const PDFJS_CDN = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@5.6.205/';
const HANDBOOK_BUCKET = 'helper-training';
const HANDBOOK_FILE = 'basic-training.pdf';

export function renderHelperTraining() {
    return `
        <section class="card helper-handbook" aria-labelledby="helper-handbook-title">
            <div class="helper-handbook-head">
                <div class="helper-handbook-title">
                    <span class="helper-handbook-book" aria-hidden="true"><i class="ph ph-book-open-text"></i></span>
                    <div>
                        <h2 id="helper-handbook-title">小幫手教戰手冊</h2>
                        <span data-handbook-meta>教育訓練 PDF</span>
                    </div>
                </div>
                <div class="helper-handbook-tools" data-handbook-tools hidden>
                    <div class="helper-handbook-pages" aria-label="頁面控制" role="group">
                        <button type="button" class="btn btn-outline" data-handbook-prev aria-label="上一頁" title="上一頁">
                            <i class="ph ph-caret-left" aria-hidden="true"></i>
                        </button>
                        <select data-handbook-page aria-label="跳到指定頁"></select>
                        <button type="button" class="btn btn-outline" data-handbook-next aria-label="下一頁" title="下一頁">
                            <i class="ph ph-caret-right" aria-hidden="true"></i>
                        </button>
                    </div>
                    <select data-handbook-zoom aria-label="手冊縮放">
                        <option value="100">符合頁面</option>
                        <option value="150">150%</option>
                        <option value="200">200%</option>
                    </select>
                </div>
            </div>
            <div class="helper-handbook-status" data-handbook-status role="status">
                <span data-handbook-message>正在載入手冊…</span>
                <button type="button" class="btn btn-outline" data-handbook-retry hidden>重新載入</button>
            </div>
            <div class="helper-handbook-reader" data-handbook-reader tabindex="0"
                 aria-label="手冊閱讀區" role="region" hidden>
                <div class="helper-handbook-sheet" data-handbook-sheet></div>
            </div>
            <div class="sr-only" data-handbook-page-text></div>
        </section>`;
}

export function initHelperTrainingActions(scope) {
    const find = (name) => scope.querySelector(`[data-handbook-${name}]`);
    const toolbar = find('tools');
    const reader = find('reader');
    const sheet = find('sheet');
    const pageSelect = find('page');
    const prev = find('prev');
    const next = find('next');
    const retry = find('retry');
    const status = find('status');
    const message = find('message');
    const pageText = find('page-text');
    let closed = false;
    let loadingTask;
    let pdf;
    let renderTask;
    let generation = 0;
    let pageNumber = 1;

    function releasePdf() {
        renderTask?.cancel();
        renderTask = undefined;
        const task = loadingTask;
        loadingTask = undefined;
        pdf = undefined;
        void task?.destroy().catch(() => {});
    }

    function showStatus(text, canRetry = false) {
        status.hidden = false;
        message.textContent = text;
        retry.hidden = !canRetry;
    }

    async function drawPage(number) {
        if (!pdf || number < 1 || number > pdf.numPages) return;
        const revision = ++generation;
        pageNumber = number;
        pageSelect.value = String(number);
        prev.disabled = number <= 1;
        next.disabled = number >= pdf.numPages;
        renderTask?.cancel();
        renderTask = undefined;
        pageText.textContent = '';
        reader.setAttribute('aria-busy', 'true');
        showStatus(`正在載入第 ${number} 頁…`);
        try {
            const page = await pdf.getPage(number);
            if (closed || generation !== revision) return;
            const base = page.getViewport({ scale: 1 });
            const viewport = page.getViewport({ scale: Math.min(2, 2400 / Math.max(base.width, base.height)) });
            const canvas = document.createElement('canvas');
            canvas.width = Math.ceil(viewport.width);
            canvas.height = Math.ceil(viewport.height);
            canvas.setAttribute('role', 'img');
            canvas.setAttribute('aria-label', `手冊第 ${number} 頁`);
            renderTask = page.render({ canvas, viewport });
            await renderTask.promise;
            if (closed || generation !== revision) return;
            sheet.style.setProperty('--handbook-page-ratio', canvas.width / canvas.height);
            sheet.replaceChildren(canvas);
            reader.hidden = false;
            reader.scrollTo({ top: 0, left: 0 });
            status.hidden = true;

            // Canvas 用來保留版面；同頁文字另提供給螢幕閱讀器。
            void page.getTextContent().then(content => {
                if (!closed && generation === revision) {
                    pageText.textContent = content.items.map(item => item.str || '').join(' ');
                }
            }).catch(() => {});
        } catch (error) {
            if (closed || generation !== revision) return;
            console.warn('[helper-handbook] render failed:', error?.message);
            sheet.replaceChildren();
            reader.hidden = true;
            showStatus('這一頁暫時無法顯示，請重新載入。', true);
        } finally {
            if (!closed && generation === revision) reader.removeAttribute('aria-busy');
        }
    }

    async function loadHandbook() {
        generation++;
        releasePdf();
        toolbar.hidden = true;
        reader.hidden = true;
        sheet.replaceChildren();
        showStatus('正在載入手冊…');
        try {
            const [pdfjs, file] = await Promise.all([
                import(`${PDFJS_CDN}legacy/build/pdf.min.mjs`),
                supabase.storage.from(HANDBOOK_BUCKET).download(HANDBOOK_FILE)
            ]);
            if (closed) return;
            if (file.error || !file.data) throw file.error || new Error('Missing training PDF');
            const data = new Uint8Array(await file.data.arrayBuffer());
            if (closed) return;
            pdfjs.GlobalWorkerOptions.workerSrc = `${PDFJS_CDN}legacy/build/pdf.worker.min.mjs`;
            loadingTask = pdfjs.getDocument({
                data, isEvalSupported: false,
                cMapUrl: `${PDFJS_CDN}cmaps/`, cMapPacked: true,
                standardFontDataUrl: `${PDFJS_CDN}standard_fonts/`, wasmUrl: `${PDFJS_CDN}wasm/`
            });
            pdf = await loadingTask.promise;
            if (closed) return;
            find('meta').textContent = `教育訓練 PDF · ${pdf.numPages} 頁`;
            pageSelect.replaceChildren(...Array.from({ length: pdf.numPages }, (_, index) => {
                const option = document.createElement('option');
                option.value = String(index + 1);
                option.textContent = `${index + 1} / ${pdf.numPages} 頁`;
                return option;
            }));
            toolbar.hidden = false;
            await drawPage(Math.min(pageNumber, pdf.numPages));
        } catch (error) {
            if (closed) return;
            releasePdf();
            console.warn('[helper-handbook] load failed:', error?.message);
            showStatus('目前無法載入手冊，請稍後再試。', true);
        }
    }

    prev.addEventListener('click', () => drawPage(pageNumber - 1));
    next.addEventListener('click', () => drawPage(pageNumber + 1));
    pageSelect.addEventListener('change', () => drawPage(Number(pageSelect.value)));
    find('zoom').addEventListener('change', (event) => {
        sheet.style.setProperty('--handbook-zoom', Number(event.currentTarget.value) / 100);
        reader.scrollTo({ top: 0, left: 0 });
    });
    retry.addEventListener('click', () => pdf ? drawPage(pageNumber) : loadHandbook());
    void loadHandbook();
    return () => {
        closed = true;
        releasePdf();
    };
}
