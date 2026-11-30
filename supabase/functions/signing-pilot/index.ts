import { LineCapStyle, PDFDocument, StandardFonts, rgb, type PDFPage, type PDFFont } from 'npm:pdf-lib@1.17.1';
import fontkit from 'npm:@pdf-lib/fontkit@1.1.1';

const PORTAL_ORIGIN = 'https://themeetingplace-pms.pages.dev';
const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const STORAGE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const SNAPSHOT_PATH = '/storage/v1/object/authenticated/signing-pilot/c576-pilot.pdf';
const SNAPSHOT_HASH = 'badaf24825e8aa78bdf1f12c1fa923b5e3214f990eabf745542a481836f49a6f';
const PAGE_SIZE = [612, 792] as const;
const DOWNLOAD_TTL = 86400;
const CHANNEL_ID = Deno.env.get('LINE_CHANNEL_ID') ?? '';
const PILOT_SUB = Deno.env.get('SIGNING_PILOT_LINE_SUB') ?? '';
const MAX_BODY_BYTES = 65536;
const MAX_POINTS = 1000;

type Point = [number, number];
type Signature = { aspect: number; strokes: Point[][] };
type PilotRequest = { action?: unknown; contractId?: unknown; idToken?: unknown; hash?: unknown; previewHash?: unknown; consent?: unknown; values?: unknown };
type Kind = 'text' | 'address' | 'tel' | 'email' | 'date' | 'signature';
type Box = readonly [left: number, top: number, width: number, height: number];
type Field = { id: string; label: string; page: number; kind: Kind; box: Box; required?: boolean; max?: number; dateParts?: readonly [number, number][] };

// Top-left PDF coordinates in points. The layout is valid for the pinned, shared co-living template.
const FIELDS: Field[] = [
    { id: 'leaseSignature', label: '住宅轉租契約・乙方簽章', page: 1, kind: 'signature', box: [290, 96.8, 139, 43], required: true },
    { id: 'identity', label: '身分證／護照號碼', page: 1, kind: 'text', box: [396, 190, 155, 18], required: true, max: 30 },
    { id: 'registeredAddress', label: '戶籍地址', page: 1, kind: 'address', box: [361, 211, 200, 19], required: true, max: 70 },
    { id: 'mailingAddress', label: '通訊地址', page: 1, kind: 'address', box: [361, 232, 200, 19], required: true, max: 70 },
    { id: 'phone', label: '租客電話', page: 1, kind: 'tel', box: [343, 253, 209, 18], required: true, max: 36 },
    { id: 'email', label: '租客 Email', page: 1, kind: 'email', box: [347, 274, 205, 18], max: 100 },
    { id: 'emergencyName', label: '緊急聯絡人姓名', page: 1, kind: 'text', box: [343, 314, 81, 16], required: true, max: 40 },
    { id: 'emergencyRelationship', label: '緊急聯絡人關係', page: 1, kind: 'text', box: [458, 314, 97, 16], required: true, max: 25 },
    { id: 'emergencyPhone', label: '緊急聯絡人電話', page: 1, kind: 'tel', box: [343, 332, 209, 16], required: true, max: 36 },
    { id: 'emergencyEmail', label: '緊急聯絡人 Email', page: 1, kind: 'email', box: [347, 350, 213, 16], max: 100 },
    { id: 'rulesSignature', label: '共居生活公約・乙方簽章', page: 4, kind: 'signature', box: [267, 425.5, 111, 54], required: true },
    { id: 'rulesDate', label: '共居生活公約・簽署日期', page: 4, kind: 'date', box: [414, 437, 100, 19], required: true, dateParts: [[414, 440.2], [450.7, 477], [487.5, 513.7]] },
    { id: 'privacySignature', label: '個人資料蒐集告知・乙方簽章', page: 4, kind: 'signature', box: [267, 661, 111, 54], required: true },
    { id: 'privacyDate', label: '個人資料蒐集告知・簽署日期', page: 4, kind: 'date', box: [414, 675.6, 100, 19], required: true, dateParts: [[414, 440.2], [450.7, 477], [487.5, 513.7]] },
];
const LAYOUT_HEADER = encodeURIComponent(JSON.stringify({ pageSize: PAGE_SIZE, fields: FIELDS }));
const INK = rgb(0.08, 0.15, 0.19);

function pilotHeaders() {
    return {
        'Access-Control-Allow-Origin': PORTAL_ORIGIN,
        'Access-Control-Allow-Headers': 'content-type, apikey',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Expose-Headers': 'X-Contract-SHA256, X-Pilot-Layout, X-Pilot-Print-URL, X-Pilot-Preview-SHA256',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Vary': 'Origin',
    };
}

function failure(status: number, message: string) {
    return Response.json({ message }, { status, headers: pilotHeaders() });
}

async function readLimitedJson(request: Request): Promise<PilotRequest | null> {
    const reader = request.body?.getReader();
    if (!reader) return null;
    const data = new Uint8Array(MAX_BODY_BYTES);
    let length = 0;
    while (true) {
        const part = await reader.read();
        if (part.done) break;
        if (length + part.value.length > data.length) {
            await reader.cancel();
            return null;
        }
        data.set(part.value, length);
        length += part.value.length;
    }
    try {
        const value = JSON.parse(new TextDecoder().decode(data.subarray(0, length)));
        return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
    } catch {
        return null;
    }
}

async function verifyLineToken(idToken: string): Promise<{ sub?: string; aud?: string; exp?: number } | null> {
    const response = await fetch('https://api.line.me/oauth2/v2.1/verify', {
        method: 'POST',
        body: new URLSearchParams({ id_token: idToken, client_id: CHANNEL_ID }),
        signal: AbortSignal.timeout(8000),
    });
    return response.ok ? await response.json() : null;
}

function validStrokes(value: unknown): value is Point[][] {
    if (!Array.isArray(value) || value.length === 0 || value.length > 40) return false;
    let count = 0;
    let hasInk = false;
    for (const stroke of value) {
        if (!Array.isArray(stroke) || stroke.length < 2) return false;
        count += stroke.length;
        if (count > MAX_POINTS) return false;
        let previous: Point | null = null;
        for (const point of stroke) {
            if (!Array.isArray(point) || point.length !== 2 ||
                !point.every(axis => typeof axis === 'number' && Number.isFinite(axis) && axis >= 0 && axis <= 1)) return false;
            if (previous && Math.hypot(previous[0] - point[0], previous[1] - point[1]) >= 0.008) hasInk = true;
            previous = point as Point;
        }
    }
    return hasInk;
}

async function pilotPdf() {
    const response = await fetch(new URL(SNAPSHOT_PATH, SUPABASE_URL), {
        headers: { apikey: STORAGE_KEY, Authorization: `Bearer ${STORAGE_KEY}` },
        signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error('Pilot PDF unavailable');
    const bytes = await response.arrayBuffer();
    return { bytes, hash: await sha256(bytes) };
}

async function sha256(bytes: ArrayBuffer) {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
}

function storageRequest(path: string, method: string, body: BodyInit, contentType = 'application/json') {
    return fetch(new URL(`/storage/v1/object/${path}`, SUPABASE_URL), {
        method,
        headers: { apikey: STORAGE_KEY, Authorization: `Bearer ${STORAGE_KEY}`, 'Content-Type': contentType, 'Cache-Control': '0' },
        body,
        signal: AbortSignal.timeout(8000),
    });
}

async function signedStorageUrl(path: string) {
    const response = await storageRequest(`sign/signing-pilot/${path}`, 'POST', JSON.stringify({ expiresIn: DOWNLOAD_TTL }));
    if (!response.ok) return null;
    const { signedURL } = await response.json();
    if (typeof signedURL !== 'string' || !signedURL.startsWith(`/object/sign/signing-pilot/${path}?`)) {
        throw new Error('Unexpected download URL');
    }
    return new URL(`/storage/v1${signedURL}`, SUPABASE_URL).href;
}

async function pdfDownloadUrl(path: string, bytes: ArrayBuffer) {
    const existing = await signedStorageUrl(path);
    if (existing) return existing;
    // The content hash names the object. Concurrent retries can sign the same PDF.
    await storageRequest(`signing-pilot/${path}`, 'POST', bytes, 'application/pdf');
    const uploaded = await signedStorageUrl(path);
    if (!uploaded) throw new Error('Pilot download unavailable');
    return uploaded;
}

async function removeOldTestCopies(today: number) {
    const listing = await storageRequest('list/signing-pilot', 'POST', JSON.stringify({
        prefix: 'copies', limit: 100, sortBy: { column: 'created_at', order: 'asc' },
    }));
    if (!listing.ok) return;
    const files: { name: string }[] = await listing.json();
    const prefixes = files.filter(file => {
        const key = /^(\d+)-[a-f0-9]{64}\.pdf$/.exec(file.name);
        return key && Number(key[1]) <= today - 2;
    }).map(file => `copies/${file.name}`);
    if (prefixes.length) await storageRequest('signing-pilot', 'DELETE', JSON.stringify({ prefixes }));
}

function readSignature(entry: unknown): Signature | null {
    if (!entry || typeof entry !== 'object') return null;
    const { aspect, strokes } = entry as Record<string, unknown>;
    if (typeof aspect !== 'number' || !Number.isFinite(aspect) || aspect < 0.4 || aspect > 5 || !validStrokes(strokes)) return null;
    return { aspect, strokes };
}

function isCalendarDate(value: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number(value.slice(0, 4)) < 1900) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function readFields(value: unknown) {
    const values = new Map<string, string | Signature>();
    if (!value || typeof value !== 'object' || Array.isArray(value)) return { error: '請填寫合約欄位。' };
    const submitted = value as Record<string, unknown>;
    if (Object.keys(submitted).some(id => !FIELDS.some(field => field.id === id))) {
        return { error: '合約有無法編輯的欄位，請重新開啟測試連結。' };
    }
    for (const field of FIELDS) {
        const entry = submitted[field.id];
        if (field.kind === 'signature') {
            const signature = readSignature(entry);
            if (!signature) return { error: `請完成「${field.label}」。` };
            values.set(field.id, signature);
            continue;
        }
        if (entry == null && !field.required) continue;
        if (typeof entry !== 'string' || entry.length > (field.max ?? 10) || /[\p{Cc}\u2028\u2029\u202A-\u202E\u2066-\u2069]/u.test(entry)) {
            return { error: `請檢查「${field.label}」的內容與長度。` };
        }
        const text = entry.trim();
        if (!text && !field.required) continue;
        if (!text || (field.kind === 'date' && !isCalendarDate(text)) ||
            (field.kind === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text))) {
            return { error: `請填寫有效的「${field.label}」。` };
        }
        values.set(field.id, text);
    }
    return { values };
}

async function contractCopy(sample: ArrayBuffer) {
    const source = await PDFDocument.load(sample);
    const copy = await PDFDocument.create();
    for (const page of await copy.copyPages(source, [0, 1, 2, 3])) {
        const { width, height } = page.getSize();
        if (width !== PAGE_SIZE[0] || height !== PAGE_SIZE[1] || page.getRotation().angle !== 0) {
            throw new Error('Unexpected pilot page layout');
        }
        const annotations = page.node.Annots();
        if (annotations) {
            // The flattened source retains two references to widgets that are already gone.
            for (let index = annotations.size() - 1; index >= 0; index--) {
                if (!copy.context.lookup(annotations.get(index))) annotations.remove(index);
            }
        }
        copy.addPage(page);
    }
    for (const field of FIELDS) {
        if (field.kind !== 'signature') continue;
        const page = copy.getPage(field.page - 1);
        const [left, top, width, height] = field.box;
        // The larger box covers the old blank line and extends into the adjacent whitespace.
        page.drawRectangle({
            x: left, y: page.getHeight() - top - height, width, height,
            color: rgb(1, 1, 1), borderColor: rgb(0.604, 0.706, 0.753), borderWidth: 0.65,
        });
    }
    copy.setTitle('C576 手機合約測試');
    const created = source.getCreationDate() ?? new Date('2026-11-30T00:00:00Z');
    copy.setCreationDate(created);
    copy.setModificationDate(created);
    return copy;
}

function drawSignature(page: PDFPage, box: Box, { aspect, strokes }: Signature) {
    const [left, top, width, height] = box;
    const points = strokes.flat();
    const xs = points.map(([x]) => x * aspect);
    const ys = points.map(([, y]) => y);
    const leftInk = Math.min(...xs);
    const rightInk = Math.max(...xs);
    const topInk = Math.min(...ys);
    const bottomInk = Math.max(...ys);
    // Fit the ink rather than the blank signing canvas, using one scale for both axes.
    const scale = Math.min((width - 4) / Math.max(0.015, rightInk - leftInk), (height - 3) / Math.max(0.015, bottomInk - topInk));
    const centerX = (leftInk + rightInk) / 2;
    const centerY = (topInk + bottomInk) / 2;
    const at = ([x, y]: Point) => ({
        x: left + width / 2 + (x * aspect - centerX) * scale,
        y: page.getHeight() - top - height / 2 - (y - centerY) * scale,
    });
    for (const stroke of strokes) {
        for (let i = 1; i < stroke.length; i++) {
            page.drawLine({ start: at(stroke[i - 1]), end: at(stroke[i]), color: INK, thickness: 1.3, lineCap: LineCapStyle.Round });
        }
    }
}

function drawTextField(page: PDFPage, field: Field, value: string, font: PDFFont) {
    const [left, top, width, height] = field.box;
    const baseline = page.getHeight() - top - height + 4;
    const write = (text: string, x: number, y: number, size: number) => page.drawText(text, { x, y, size, font, color: INK });
    if (field.dateParts) {
        value.split('-').forEach((part, index) => {
            const [start, end] = field.dateParts![index];
            write(part, (start + end - font.widthOfTextAtSize(part, 9)) / 2, baseline - 1, 9);
        });
        return true;
    }
    const space = width - 5;
    const size = Math.min(10, 10 * space / font.widthOfTextAtSize(value, 10));
    if (size >= 8) {
        write(value, left + 2, baseline, size);
        return true;
    }
    if (field.kind !== 'address') return false;

    const chars = Array.from(value);
    let first = '';
    while (chars.length && font.widthOfTextAtSize(first + chars[0], 8) <= space) first += chars.shift();
    const second = chars.join('');
    if (font.widthOfTextAtSize(second, 8) > space) return false;
    write(first, left + 2, baseline + 8.5, 8);
    write(second, left + 2, baseline, 8);
    return true;
}

async function handler(request: Request) {
    if (request.headers.get('origin') !== PORTAL_ORIGIN) return failure(403, '請從聚空間的簽署測試頁進入。');
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: pilotHeaders() });
    if (request.method !== 'POST') return failure(405, '請重新開啟簽署測試。');
    if (!CHANNEL_ID || !SUPABASE_URL || !STORAGE_KEY || !/^U[a-f0-9]{32}$/i.test(PILOT_SUB)) {
        return failure(503, '手機簽署測試尚未開放。');
    }

    try {
        const body = await readLimitedJson(request);
        if (!body || typeof body.idToken !== 'string' || !body.idToken || body.idToken.length > 4096) {
            return failure(401, '請重新登入 LINE。');
        }
        const identity = await verifyLineToken(body.idToken);
        if (!identity || identity.aud !== CHANNEL_ID || !Number.isFinite(identity.exp) ||
            (identity.exp ?? 0) <= Date.now() / 1000) return failure(401, 'LINE 登入已失效，請重新開啟連結。');
        if (identity.sub !== PILOT_SUB) return failure(403, '這個 LINE 帳號未受邀參加簽署測試。');
        if (body.contractId !== 'C576') return failure(409, '請重新開啟簽署測試連結，閱讀 C576。');

        if (body.action !== 'review-form' && body.action !== 'preview-form' && body.action !== 'sign-form') {
            return failure(409, '測試頁已更新，請重新開啟 LINE 裡的測試連結。');
        }
        const snapshot = await pilotPdf();
        if (snapshot.hash !== SNAPSHOT_HASH) return failure(409, '測試合約版型已變更，欄位需要重新定位。');
        const headers = { ...pilotHeaders(), 'Content-Type': 'application/pdf', 'X-Contract-SHA256': snapshot.hash };
        const pdfResponse = (bytes: ArrayBuffer, extra = {}) => new Response(bytes, { headers: { ...headers, ...extra } });
        if (body.action === 'review-form') {
            const pdf = await contractCopy(snapshot.bytes);
            const bytes = new Uint8Array(await pdf.save()).buffer;
            const url = await pdfDownloadUrl(`paper/${await sha256(bytes)}.pdf`, bytes);
            return pdfResponse(bytes, { 'X-Pilot-Layout': LAYOUT_HEADER, 'X-Pilot-Print-URL': url });
        }
        if (body.hash !== snapshot.hash) return failure(409, '測試合約已更新，請重新開啟並閱讀。');
        if (body.action === 'sign-form' && body.consent !== true) return failure(422, '請勾選同意電子簽署。');
        const { values, error } = readFields(body.values);
        if (!values) return failure(422, error);

        const pdf = await contractCopy(snapshot.bytes);
        const latin = await pdf.embedFont(StandardFonts.Helvetica);
        let chinese: PDFFont | undefined;
        let supported: Set<number> | undefined;
        for (const field of FIELDS) {
            const value = values.get(field.id);
            if (value == null) continue;
            const page = pdf.getPage(field.page - 1);
            if (typeof value !== 'string') {
                drawSignature(page, field.box, value);
                continue;
            }
            let font = latin;
            if (/[^\x20-\x7E]/.test(value)) {
                if (!chinese) {
                    const source = await fetch(`${PORTAL_ORIGIN}/assets/fonts/kaiu.ttf`, { signal: AbortSignal.timeout(8000) });
                    if (!source.ok) throw new Error('Pilot font unavailable');
                    pdf.registerFontkit(fontkit);
                    chinese = await pdf.embedFont(await source.arrayBuffer(), { subset: true });
                    supported = new Set(chinese.getCharacterSet());
                }
                font = chinese;
                if (Array.from(value).some(character => !supported?.has(character.codePointAt(0)!))) {
                    return failure(422, `「${field.label}」有 PDF 無法顯示的字元，請更換測試資料。`);
                }
            }
            if (!drawTextField(page, field, value, font)) {
                return failure(422, `「${field.label}」的內容超出原欄位，請縮短後再試。`);
            }
        }
        const bytes = new Uint8Array(await pdf.save()).buffer;
        const previewHash = await sha256(bytes);
        if (body.action === 'preview-form') return pdfResponse(bytes, { 'X-Pilot-Preview-SHA256': previewHash });
        if (body.previewHash !== previewHash) return failure(409, '確認的 PDF 已變更，請回上一頁重新預覽。');
        const today = Math.floor(Date.now() / (DOWNLOAD_TTL * 1000));
        const filename = `${today}-${previewHash}.pdf`;
        const url = await pdfDownloadUrl(`copies/${filename}`, bytes);
        await removeOldTestCopies(today).catch(() => {});
        return Response.json({ url }, { headers: pilotHeaders() });
    } catch {
        return failure(502, '暫時無法完成測試，請稍後再試。');
    }
}

Deno.serve(handler);
