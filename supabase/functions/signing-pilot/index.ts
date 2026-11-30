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
const CONTRACT_TEMPLATES: Record<string, string> = {
    B001: '8071e92c8ec7d94c85ff85512e5945a620de0d9b0acc7e4795d8c74ea6ea9f54',
    B002: '7f66af25ea135bb194855d6233cfea1cd676fe0d299dce25ba3235e567f89948',
    B003: 'bfac384dd748a3edb65d3a62b0ac84a0550abf44c3115e2293dd177443c54a51',
    B004: '93e855da54abab054b5d33224d2299cd5f56b236c39f28d179166f1026dc9fcd',
    B005: '7088b5d3d02f4148ab32358c215eebcbe1fe3b41138399c4d39e2c9e89754396',
    B006: '47d5c42da2206e9d0ed838f12ac69d57075cb44eb966fe80ebc8eb5f84a5ea36',
};
const CONTRACT_ID = /^C\d{1,12}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const LEASE_TERM_FIELDS = [
    'tenant', 'property_id', 'property_name', 'building_id', 'contract_type', 'sign_date',
    'start_date', 'end_date', 'term_months', 'amount', 'deposit_amount',
] as const;

type Point = [number, number];
type Signature = { aspect: number; strokes: Point[][] };
type PilotRequest = { action?: unknown; contractId?: unknown; inviteId?: unknown; idToken?: unknown; hash?: unknown; previewHash?: unknown; consent?: unknown; values?: unknown; sourcePath?: unknown; contractUpdatedAt?: unknown; templateHash?: unknown; templateUpdatedAt?: unknown; documentKey?: unknown };
type LeaseTerms = Array<string | number | null>;
type LeaseRecord = Record<typeof LEASE_TERM_FIELDS[number], string | number | null> & {
    id: string; tenant: string; property_id: string; building_id: string; contract_type: string; updated_at: string;
    status: string; signed_file_url: string | null; terminated_date: string | null; renewal_state: string;
};
type Invitation = { id: string; contract_id: string; tenant_id: string; line_user_id: string; contract_updated_at: string; lease_terms: LeaseTerms | null; source_sha256: string; expires_at: string; submitted_at: string | null; signed_sha256: string | null };
type SignatureSubmission = { storage_path: string; final_storage_path: string | null; status: 'pending' | 'approved' };
type Kind = 'text' | 'address' | 'tel' | 'email' | 'date' | 'signature';
type Box = readonly [left: number, top: number, width: number, height: number];
type Field = { id: string; label: string; labelEn: string; page: number; kind: Kind; box: Box; required?: boolean; max?: number; dateParts?: readonly [number, number][] };

// Top-left PDF coordinates in points. The layout is valid for the pinned, shared co-living template.
const FIELDS: Field[] = [
    { id: 'leaseSignature', label: '住宅轉租契約・乙方簽章', labelEn: 'Residential sublease signature', page: 1, kind: 'signature', box: [292.9, 96.8, 129.5, 23.2], required: true },
    { id: 'identity', label: '身分證／護照號碼', labelEn: 'ID or passport number', page: 1, kind: 'text', box: [396, 190, 155, 18], required: true, max: 30 },
    { id: 'registeredAddress', label: '戶籍地址', labelEn: 'Registered address', page: 1, kind: 'address', box: [361, 211, 200, 19], required: true, max: 70 },
    { id: 'mailingAddress', label: '通訊地址', labelEn: 'Mailing address', page: 1, kind: 'address', box: [361, 232, 200, 19], required: true, max: 70 },
    { id: 'phone', label: '租客電話', labelEn: 'Your phone number', page: 1, kind: 'tel', box: [343, 253, 209, 18], required: true, max: 36 },
    { id: 'email', label: '租客 Email', labelEn: 'Your email address', page: 1, kind: 'email', box: [347, 274, 205, 18], max: 100 },
    { id: 'emergencyName', label: '緊急聯絡人姓名', labelEn: 'Emergency contact name', page: 1, kind: 'text', box: [343, 314, 81, 16], required: true, max: 40 },
    { id: 'emergencyRelationship', label: '緊急聯絡人關係', labelEn: 'Emergency contact relationship to you', page: 1, kind: 'text', box: [458, 314, 97, 16], required: true, max: 25 },
    { id: 'emergencyPhone', label: '緊急聯絡人電話', labelEn: 'Emergency contact phone number', page: 1, kind: 'tel', box: [343, 332, 209, 16], required: true, max: 36 },
    { id: 'emergencyEmail', label: '緊急聯絡人 Email', labelEn: 'Emergency contact email address', page: 1, kind: 'email', box: [347, 350, 213, 16], max: 100 },
    { id: 'rulesSignature', label: '共居生活公約・乙方簽章', labelEn: 'House rules signature', page: 4, kind: 'signature', box: [269.3, 425.5, 105.6, 29.75], required: true },
    { id: 'rulesDate', label: '共居生活公約・簽署日期', labelEn: 'House rules signing date', page: 4, kind: 'date', box: [414, 437, 100, 19], required: true, dateParts: [[414, 440.2], [450.7, 477], [487.5, 513.7]] },
    { id: 'privacySignature', label: '個人資料蒐集告知・乙方簽章', labelEn: 'Privacy notice signature', page: 4, kind: 'signature', box: [269.3, 661, 105.6, 33], required: true },
    { id: 'privacyDate', label: '個人資料蒐集告知・簽署日期', labelEn: 'Privacy notice signing date', page: 4, kind: 'date', box: [414, 675.6, 100, 19], required: true, dateParts: [[414, 440.2], [450.7, 477], [487.5, 513.7]] },
];
const LAYOUT_HEADER = encodeURIComponent(JSON.stringify({ pageSize: PAGE_SIZE, fields: FIELDS }));
const INK = rgb(0.08, 0.15, 0.19);

function pilotHeaders() {
    return {
        'Access-Control-Allow-Origin': PORTAL_ORIGIN,
        'Access-Control-Allow-Headers': 'content-type, apikey, authorization, x-client-info',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Expose-Headers': 'X-Contract-SHA256, X-Pilot-Layout, X-Pilot-Print-URL, X-Pilot-Preview-SHA256, X-Signing-Contract, X-Signing-Result, X-Signed-PDF-URL',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Vary': 'Origin',
    };
}

function failure(status: number, message: string, messageEn: string) {
    return Response.json({ message, messageEn }, { status, headers: pilotHeaders() });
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

async function readPdf(path: string) {
    const response = await fetch(new URL(path, SUPABASE_URL), {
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

async function signedStorageUrl(path: string, expiresIn = DOWNLOAD_TTL) {
    const response = await storageRequest(`sign/signing-pilot/${path}`, 'POST', JSON.stringify({ expiresIn }));
    if (!response.ok) return null;
    const { signedURL } = await response.json();
    if (typeof signedURL !== 'string' || !signedURL.startsWith(`/object/sign/signing-pilot/${path}?`)) {
        throw new Error('Unexpected download URL');
    }
    return new URL(`/storage/v1${signedURL}`, SUPABASE_URL).href;
}

async function pdfDownloadUrl(path: string, bytes: ArrayBuffer, invitation?: Invitation) {
    const sign = () => {
        const expiresIn = invitation ? invitationSecondsLeft(invitation) : DOWNLOAD_TTL;
        if (!(expiresIn > 0)) throw new Error('Signing link expired');
        return signedStorageUrl(path, expiresIn);
    };
    const existing = await sign();
    if (existing) return existing;
    // The content hash names the object. Concurrent retries can sign the same PDF.
    await storageRequest(`signing-pilot/${path}`, 'POST', bytes, 'application/pdf');
    const uploaded = await sign();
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
    const invalid = (message: string, messageEn: string) => ({ error: [message, messageEn] as const });
    if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid('請填寫合約欄位。', 'Please fill in the lease fields.');
    const submitted = value as Record<string, unknown>;
    if (Object.keys(submitted).some(id => !FIELDS.some(field => field.id === id))) {
        return invalid('合約有無法編輯的欄位，請重新開啟測試連結。', 'Some fields cannot be edited. Please reopen the signing link.');
    }
    for (const field of FIELDS) {
        const entry = submitted[field.id];
        if (field.kind === 'signature') {
            const signature = readSignature(entry);
            if (!signature) return invalid(`請完成「${field.label}」。`, `Please complete the “${field.labelEn}” field.`);
            values.set(field.id, signature);
            continue;
        }
        if (entry == null && !field.required) continue;
        if (typeof entry !== 'string' || entry.length > (field.max ?? 10) || /[\p{Cc}\u2028\u2029\u202A-\u202E\u2066-\u2069]/u.test(entry)) {
            return invalid(`請檢查「${field.label}」的內容與長度。`, `Please check the text and length of “${field.labelEn}”.`);
        }
        const text = entry.trim();
        if (!text && !field.required) continue;
        if (!text || (field.kind === 'date' && !isCalendarDate(text)) ||
            (field.kind === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text))) {
            return invalid(`請填寫有效的「${field.label}」。`, `Please enter a valid value for “${field.labelEn}”.`);
        }
        values.set(field.id, text);
    }
    return { values };
}

async function contractCopy(sample: ArrayBuffer, live: boolean) {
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
    copy.setTitle(live ? (source.getTitle()?.trim() || '租賃合約') : 'C576 手機合約測試');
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
    // Fit the ink with a single scale and place it just above the original signing line.
    const scale = Math.min((width - 7) / Math.max(0.015, rightInk - leftInk), (height - 4) / Math.max(0.015, bottomInk - topInk));
    const baseline = page.getHeight() - (top + height - 2.5);
    const at = ([x, y]: Point) => ({
        x: left + 4 + (x * aspect - leftInk) * scale,
        y: baseline + (bottomInk - y) * scale,
    });
    for (const stroke of strokes) {
        for (let i = 1; i < stroke.length; i++) {
            page.drawLine({ start: at(stroke[i - 1]), end: at(stroke[i]), color: INK, thickness: 1, lineCap: LineCapStyle.Round });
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

function serviceRequest(path: string, options: RequestInit = {}, token = STORAGE_KEY) {
    return fetch(new URL(path, SUPABASE_URL), {
        ...options,
        headers: { apikey: STORAGE_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(8000),
    });
}

async function rows<T>(table: string, filters: Record<string, string>): Promise<T[]> {
    const response = await serviceRequest(`/rest/v1/${table}?${new URLSearchParams(filters)}`);
    if (!response.ok) throw new Error('Signing records unavailable');
    return response.json();
}

function leaseForSigning(id: string) {
    return rows<LeaseRecord>('contracts', {
        id: `eq.${id}`,
        select: ['id', 'updated_at', 'status', 'signed_file_url', 'terminated_date', 'renewal_state', ...LEASE_TERM_FIELDS].join(','),
    }).then(records => records[0]);
}

function leaseIsOpen(lease: LeaseRecord | undefined): lease is LeaseRecord {
    return Boolean(lease && ['cohousing', 'managed-tenant'].includes(lease.contract_type) && !lease.signed_file_url &&
        !lease.terminated_date && lease.renewal_state !== 'terminated' && !['已簽署', '已終止'].includes(lease.status));
}

function leaseTerms(lease: LeaseRecord): LeaseTerms {
    return LEASE_TERM_FIELDS.map(field => lease[field] ?? null);
}

function invitationMatchesLease(invitation: Invitation, lease: LeaseRecord) {
    return invitation.lease_terms ? JSON.stringify(invitation.lease_terms) === JSON.stringify(leaseTerms(lease)) :
        invitation.contract_updated_at === lease.updated_at;
}

async function purgeExpiredInvitationSources() {
    const now = new Date().toISOString();
    const expired = await rows<{ id: string }>('contract_signing_invites', {
        expires_at: `lt.${now}`, source_removed_at: 'is.null', select: 'id', order: 'expires_at.asc', limit: '20',
    });
    const ids = expired.map(record => record.id).filter(id => UUID.test(id));
    if (!ids.length) return;
    const response = await storageRequest('signing-pilot', 'DELETE', JSON.stringify({ prefixes: ids.map(id => `invites/${id}.pdf`) }));
    if (response.ok) {
        await serviceRequest(`/rest/v1/contract_signing_invites?id=in.(${ids.join(',')})`, { method: 'PATCH', body: JSON.stringify({ source_removed_at: now }) });
    }
}

async function issueInvitation(request: Request, body: PilotRequest) {
    const token = request.headers.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1];
    const account = token ? await serviceRequest('/auth/v1/user', {}, token) : null;
    const user = account?.ok ? await account.json() : null;
    const admins = user?.id && typeof user.email === 'string' ? await rows<{ role: string }>('admins', {
        email: `eq.${user.email.toLowerCase()}`, select: 'role',
    }) : [];
    if (admins[0]?.role !== 'owner') return failure(403, '只有 Owner 可以建立簽署連結。', 'Only the owner can create a signing link.');

    const { contractId, sourcePath, documentKey } = body;
    if (typeof contractId !== 'string' || !CONTRACT_ID.test(contractId) || typeof sourcePath !== 'string' ||
        !/^online-signing-staging\/[a-f0-9-]{36}\.pdf$/.test(sourcePath) ||
        (documentKey !== undefined && (typeof documentKey !== 'string' || !/^[a-f0-9]{64}$/.test(documentKey)))) {
        return failure(400, '合約或 PDF 檔名不正確。', 'The lease or PDF reference is invalid.');
    }
    const lease = await leaseForSigning(contractId);
    if (!leaseIsOpen(lease) || lease.updated_at !== body.contractUpdatedAt) {
        return failure(409, '合約已更新、簽署或終止，請重新確認後建立連結。', 'The lease changed or is closed. Refresh it before creating a link.');
    }

    const building = lease.building_id || (await rows<{ building_id: string }>('properties', {
        id: `eq.${lease.property_id}`, select: 'building_id',
    }))[0]?.building_id;
    const [template] = await rows<{ updated_at: string }>('contract_templates', { building_id: `eq.${building}`, select: 'updated_at' });
    if (!building || !template || template.updated_at !== body.templateUpdatedAt || CONTRACT_TEMPLATES[building] !== body.templateHash) {
        return failure(409, '此合約樣板需要重新確認簽署位置。', 'The signing fields must be checked for this lease template.');
    }

    const tenants = await rows<{ id: string; line_user_id: string }>('tenants', {
        name: `eq.${lease.tenant}`, line_user_id: 'not.is.null', select: 'id,line_user_id', limit: '2',
    });
    if (tenants.length !== 1 || !/^U[a-f0-9]{32}$/i.test(tenants[0].line_user_id)) {
        return failure(409, '無法確認唯一的租客 LINE 綁定，請先到租客清單確認。', 'Check the tenant’s LINE link in the tenant list before sharing a signing link.');
    }
    const pending = await rows<{ id: string }>('contract_signature_submissions', {
        contract_id: `eq.${contractId}`, status: 'eq.pending', select: 'id', limit: '1',
    });
    if (pending.length) return failure(409, '這份合約已有待確認的簽署檔。', 'A signed copy of this lease is already pending review.');

    const snapshot = await readPdf(`/storage/v1/object/authenticated/contract-pdfs/${sourcePath}`);
    const document = await PDFDocument.load(snapshot.bytes);
    if (document.getPageCount() !== 4 || document.getPages().some(page =>
        page.getWidth() !== PAGE_SIZE[0] || page.getHeight() !== PAGE_SIZE[1] || page.getRotation().angle !== 0)) {
        return failure(409, 'PDF 頁數或尺寸與簽署版型不符。', 'The PDF does not match the four-page signing layout.');
    }
    const id = crypto.randomUUID();
    const path = `invites/${id}.pdf`;
    const upload = await storageRequest(`signing-pilot/${path}`, 'POST', snapshot.bytes, 'application/pdf');
    if (!upload.ok) throw new Error('Signing source upload failed');
    let created: Response;
    try {
        created = await serviceRequest('/rest/v1/contract_signing_invites', { method: 'POST', body: JSON.stringify({
            id, contract_id: contractId, tenant_id: tenants[0].id, line_user_id: tenants[0].line_user_id,
            issued_by: user.id, contract_updated_at: lease.updated_at, lease_terms: leaseTerms(lease),
            source_sha256: snapshot.hash, document_key: documentKey ?? null,
        }) });
    } catch {
        // If the response was lost, the insert may already have succeeded.
        const records = await rows<Invitation>('contract_signing_invites', { id: `eq.${id}`, select: 'id' });
        if (!records.length) throw new Error('Signing link creation failed');
        return invitationLink(id);
    }
    if (!created.ok) {
        await storageRequest('signing-pilot', 'DELETE', JSON.stringify({ prefixes: [path] })).catch(() => {});
        throw new Error('Signing link creation failed');
    }
    await purgeExpiredInvitationSources().catch(() => {});
    return invitationLink(id);
}

function invitationLink(id: string) {
    const url = new URL('/liff/signing-pilot/', PORTAL_ORIGIN);
    url.searchParams.set('invite', id);
    return Response.json({ inviteId: id, url: url.href }, { headers: pilotHeaders() });
}

async function recordSignedLease(invitation: Invitation, hash: string, bytes: ArrayBuffer) {
    const path = `pending-signatures/${invitation.contract_id}/online_${invitation.id}_${hash}.pdf`;
    const upload = await storageRequest(`contract-pdfs/${path}`, 'POST', bytes, 'application/pdf');
    if (!upload.ok) {
        const existing = await readPdf(`/storage/v1/object/authenticated/contract-pdfs/${path}`);
        if (existing.hash !== hash) throw new Error('Existing signing file differs');
    }
    const response = await serviceRequest('/rest/v1/rpc/record_online_contract_signature', { method: 'POST', body: JSON.stringify({
        p_invite: invitation.id, p_line_user: invitation.line_user_id, p_pdf_hash: hash, p_file_size: bytes.byteLength,
    }) });
    if (!response.ok) throw new Error('Signing review submission failed');
    return await response.json() === true;
}

function invitationSecondsLeft(invitation: Invitation) {
    return Math.floor((Date.parse(invitation.expires_at) - Date.now()) / 1000);
}

function expiredInvitation() {
    return failure(410, '簽署連結已過期，請在 LINE 聯繫小編。', 'This signing link has expired. Please message our team on LINE.');
}

async function submittedLeaseCopy(invitation: Invitation, asPdf: boolean) {
    const hash = invitation.signed_sha256;
    const day = Math.floor(Date.parse(invitation.submitted_at ?? '') / (DOWNLOAD_TTL * 1000));
    if (!hash || !/^[a-f0-9]{64}$/.test(hash) || !Number.isFinite(day)) throw new Error('Signed PDF record unavailable');

    const [submission] = await rows<SignatureSubmission>('contract_signature_submissions', {
        id: `eq.${invitation.id}`, contract_id: `eq.${invitation.contract_id}`, status: 'in.(pending,approved)',
        select: 'storage_path,final_storage_path,status',
    });
    if (!submission) {
        return failure(409, '這份簽署檔目前無法查看，請在 LINE 聯繫小編。', 'This signed copy is no longer available. Please message our team on LINE.');
    }

    const path = `copies/${day}-${hash}.pdf`;
    // 使用送出時的副本，讓下載網址在管理員移動待審檔後仍能使用。
    let pdf = await readPdf(`/storage/v1/object/authenticated/signing-pilot/${path}`).catch(() => null);
    if (!pdf) {
        const pendingPath = `pending-signatures/${invitation.contract_id}/online_${invitation.id}_${hash}.pdf`;
        const archivedPath = submission.final_storage_path;
        const storedPath = submission.status === 'approved' && archivedPath?.startsWith(`online-signed_${invitation.contract_id}_`) && /^[\w-]+\.pdf$/.test(archivedPath)
            ? archivedPath : pendingPath;
        if (submission.status === 'pending' && submission.storage_path !== pendingPath) throw new Error('Signed PDF location does not match');
        pdf = await readPdf(`/storage/v1/object/authenticated/contract-pdfs/${storedPath}`);
    }
    if (pdf.hash !== hash) throw new Error('Signed PDF does not match the submitted copy');
    if (!(invitationSecondsLeft(invitation) > 0)) return expiredInvitation();
    const url = await pdfDownloadUrl(path, pdf.bytes, invitation);
    if (!asPdf) return Response.json({ url }, { headers: pilotHeaders() });
    return new Response(pdf.bytes, { headers: {
        ...pilotHeaders(), 'Content-Type': 'application/pdf', 'X-Signing-Contract': invitation.contract_id,
        'X-Signing-Result': 'submitted', 'X-Signed-PDF-URL': url,
    } });
}

async function handler(request: Request) {
    if (request.headers.get('origin') !== PORTAL_ORIGIN) return failure(403, '請從聚空間的簽署測試頁進入。', 'Please open The Meeting Place signing page.');
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: pilotHeaders() });
    if (request.method !== 'POST') return failure(405, '請重新開啟簽署測試。', 'Please reopen the signing link.');
    if (!CHANNEL_ID || !SUPABASE_URL || !STORAGE_KEY) {
        return failure(503, '手機簽署測試尚未開放。', 'The signing test is not available yet.');
    }

    try {
        const body = await readLimitedJson(request);
        if (body?.action === 'issue') return await issueInvitation(request, body);
        if (!body || typeof body.idToken !== 'string' || !body.idToken || body.idToken.length > 4096) {
            return failure(401, '請重新登入 LINE。', 'Please sign in to LINE again.');
        }
        const identity = await verifyLineToken(body.idToken);
        if (!identity || identity.aud !== CHANNEL_ID || !Number.isFinite(identity.exp) ||
            (identity.exp ?? 0) <= Date.now() / 1000) return failure(401, 'LINE 登入已失效，請重新開啟連結。', 'Your LINE session expired. Please reopen the link.');
        if (body.action !== 'review-form' && body.action !== 'preview-form' && body.action !== 'sign-form') {
            return failure(409, '測試頁已更新，請重新開啟 LINE 裡的測試連結。', 'The test page has been updated. Please reopen the link in LINE.');
        }
        let invitation: Invitation | undefined;
        let snapshotPath = SNAPSHOT_PATH;
        const live = body.inviteId !== undefined;
        if (live) {
            if (typeof body.inviteId !== 'string' || !UUID.test(body.inviteId)) {
                return failure(400, '簽署連結格式不正確。', 'This signing link is invalid.');
            }
            [invitation] = await rows<Invitation>('contract_signing_invites', { id: `eq.${body.inviteId}`, select: '*' });
            if (!invitation || invitation.line_user_id !== identity.sub) {
                return failure(403, '請使用簽署連結指定的 LINE 帳號。', 'Please use the LINE account that received this signing link.');
            }
            if (!(invitationSecondsLeft(invitation) > 0)) return expiredInvitation();
            const [tenant] = await rows<{ line_user_id: string }>('tenants', { id: `eq.${invitation.tenant_id}`, select: 'line_user_id' });
            if (tenant?.line_user_id !== identity.sub) {
                return failure(403, '此合約的 LINE 綁定已變更，請聯繫小編。', 'The LINE account for this lease changed. Please message our team on LINE.');
            }
            if (invitation.submitted_at) {
                if (body.action === 'review-form') return await submittedLeaseCopy(invitation, true);
                if (body.action === 'sign-form' && body.consent === true && body.previewHash === invitation.signed_sha256) {
                    return await submittedLeaseCopy(invitation, false);
                }
                return failure(409, '這份合約已送出簽署檔，請重新開啟連結查看。', 'You have already submitted a signed copy. Reopen the link to view it.');
            }
            const lease = await leaseForSigning(invitation.contract_id);
            if (!leaseIsOpen(lease) || !invitationMatchesLease(invitation, lease)) {
                return failure(409, '合約或 LINE 綁定已更新，請在 LINE 聯繫小編。', 'The lease or LINE link has changed. Please message our team on LINE.');
            }
            snapshotPath = `/storage/v1/object/authenticated/signing-pilot/invites/${invitation.id}.pdf`;
        } else {
            if (!/^U[a-f0-9]{32}$/i.test(PILOT_SUB) || identity.sub !== PILOT_SUB) return failure(403, '這個 LINE 帳號未受邀參加簽署測試。', 'This LINE account was not invited to the signing test.');
            if (body.contractId !== 'C576') return failure(409, '請重新開啟簽署測試連結，閱讀 C576。', 'Please reopen the test link for lease C576.');
        }
        const snapshot = await readPdf(snapshotPath);
        if (snapshot.hash !== (invitation?.source_sha256 ?? SNAPSHOT_HASH)) {
            return failure(409, '合約版型已變更，請聯繫小編。', 'The lease PDF has changed. Please message our team on LINE.');
        }
        const headers = { ...pilotHeaders(), 'Content-Type': 'application/pdf', 'X-Contract-SHA256': snapshot.hash };
        const pdfResponse = (bytes: ArrayBuffer, extra = {}) => new Response(bytes, { headers: { ...headers, ...extra } });
        if (body.action === 'review-form') {
            const pdf = await contractCopy(snapshot.bytes, live);
            const bytes = new Uint8Array(await pdf.save()).buffer;
            const url = invitation ? await signedStorageUrl(`invites/${invitation.id}.pdf`, Math.max(1, Math.floor((Date.parse(invitation.expires_at) - Date.now()) / 1000))) :
                await pdfDownloadUrl(`paper/${await sha256(bytes)}.pdf`, bytes);
            if (!url) throw new Error('Lease download unavailable');
            return pdfResponse(bytes, { 'X-Pilot-Layout': LAYOUT_HEADER, 'X-Pilot-Print-URL': url, 'X-Signing-Contract': invitation?.contract_id ?? 'C576' });
        }
        if (body.hash !== snapshot.hash) return failure(409, '測試合約已更新，請重新開啟並閱讀。', 'The lease has been updated. Please reopen it and review the new version.');
        if (body.action === 'sign-form' && body.consent !== true) return failure(422, '請勾選同意電子簽署。', 'Please check the box to agree to electronic signing.');
        const { values, error } = readFields(body.values);
        if (!values) return failure(422, ...error);

        const pdf = await contractCopy(snapshot.bytes, live);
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
                    return failure(422, `「${field.label}」有 PDF 無法顯示的字元，請更換測試資料。`, `The PDF font does not support some characters in “${field.labelEn}”. Please enter different test details.`);
                }
            }
            if (!drawTextField(page, field, value, font)) {
                return failure(422, `「${field.label}」的內容超出原欄位，請縮短後再試。`, `The text in “${field.labelEn}” is too long for the PDF field. Please shorten it.`);
            }
        }
        const bytes = new Uint8Array(await pdf.save()).buffer;
        const previewHash = await sha256(bytes);
        if (body.action === 'preview-form') return pdfResponse(bytes, { 'X-Pilot-Preview-SHA256': previewHash });
        if (body.previewHash !== previewHash) return failure(409, '確認的 PDF 已變更，請回上一頁重新預覽。', 'The PDF has changed. Go back and preview it again.');
        if (invitation && !await recordSignedLease(invitation, previewHash, bytes)) {
            return failure(409, '這份簽署檔無法送審，請在 LINE 聯繫小編。', 'This signed copy could not be submitted for review. Please message our team on LINE.');
        }
        const today = Math.floor(Date.now() / (DOWNLOAD_TTL * 1000));
        const filename = `${today}-${previewHash}.pdf`;
        if (invitation && !(invitationSecondsLeft(invitation) > 0)) return expiredInvitation();
        const url = await pdfDownloadUrl(`copies/${filename}`, bytes, invitation);
        await removeOldTestCopies(today).catch(() => {});
        return Response.json({ url }, { headers: pilotHeaders() });
    } catch {
        return failure(502, '暫時無法完成測試，請稍後再試。', 'The signing test could not be completed. Please try again shortly.');
    }
}

Deno.serve(handler);
