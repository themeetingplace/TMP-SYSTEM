import { PDFDocument, StandardFonts, rgb } from 'npm:pdf-lib@1.17.1';

const PORTAL_ORIGIN = 'https://themeetingplace-pms.pages.dev';
const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const STORAGE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const SNAPSHOT_PATH = '/storage/v1/object/authenticated/signing-pilot/c576-pilot.pdf';
const CHANNEL_ID = Deno.env.get('LINE_CHANNEL_ID') ?? '';
const PILOT_SUB = Deno.env.get('SIGNING_PILOT_LINE_SUB') ?? '';
const MAX_BODY_BYTES = 32768;
const MAX_POINTS = 1000;

type Point = [number, number];
type PilotRequest = { action?: unknown; contractId?: unknown; idToken?: unknown; hash?: unknown; consent?: unknown; strokes?: unknown };

function pilotHeaders() {
    return {
        'Access-Control-Allow-Origin': PORTAL_ORIGIN,
        'Access-Control-Allow-Headers': 'content-type, apikey',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Expose-Headers': 'X-Contract-SHA256',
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
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const hash = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
    return { bytes, hash };
}

async function signedCopy(sample: ArrayBuffer, strokes: Point[][]): Promise<Uint8Array> {
    const pdf = await PDFDocument.load(sample);
    const page = pdf.getPage(pdf.getPageCount() - 1);
    const at = ([x, y]: Point) => ({ x: 40 + x * 360, y: 114 - y * 44 });
    for (const stroke of strokes) {
        for (let i = 1; i < stroke.length; i++) {
            page.drawLine({ start: at(stroke[i - 1]), end: at(stroke[i]), color: rgb(0.12, 0.16, 0.12), thickness: 1.1 });
        }
    }
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    page.drawText(`Demo signed at ${new Date().toISOString().slice(0, 19).replace('T', ' ')} UTC`, {
        x: 40, y: 59, size: 7, font, color: rgb(0.36, 0.37, 0.33),
    });
    return pdf.save();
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

        if (body.action !== 'review' && body.action !== 'sign') return failure(400, '請重新開啟簽署測試。');
        const snapshot = await pilotPdf();
        const headers = { ...pilotHeaders(), 'Content-Type': 'application/pdf', 'X-Contract-SHA256': snapshot.hash };
        if (body.action === 'review') return new Response(snapshot.bytes, { headers });
        if (body.hash !== snapshot.hash) return failure(409, '測試合約已更新，請重新開啟並閱讀。');
        if (body.consent !== true || !validStrokes(body.strokes)) {
            return failure(422, '請確認同意並在簽名區完成手寫簽名。');
        }
        const pdf = await signedCopy(snapshot.bytes, body.strokes);
        return new Response(new Uint8Array(pdf).buffer, { headers });
    } catch {
        return failure(502, '暫時無法完成測試，請稍後再試。');
    }
}

Deno.serve(handler);
