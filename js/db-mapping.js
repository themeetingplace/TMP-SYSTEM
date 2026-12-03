// camelCase (JS / mockData) ↔ snake_case (Postgres) 雙向轉換
// 被 migrate-to-supabase.js 跟 sync.js 共用

// HTML 日期／時間欄位清空後會留下空字串；Postgres 的 date/timestamptz 不接受 ""。
// 統一在 mapping 邊界轉成 null，避免一筆空日期讓同批資料全部無法同步。
const nullableDate = value => (
    value == null || (typeof value === 'string' && value.trim() === '')
        ? null
        : value
);

// === JS → DB ===
export const toDb = {
    building: b => ({
        id: b.id,
        name: b.name,
        base_address: b.baseAddress ?? null,
        group: b.group ?? null,
        status: b.status ?? 'active',
        note: b.note ?? null,
        // 代管 + 房屋資料 擴充欄位 (sql/21)
        mode: b.mode ?? 'cohousing',
        owner_id: b.ownerId ?? null,
        layout: b.layout ?? null,
        area_size: b.areaSize != null ? Number(b.areaSize) : null,
        monthly_rent: b.monthlyRent != null ? Number(b.monthlyRent) : null,
        rent_includes_tax: !!b.rentIncludesTax,
        rent_term: b.rentTerm ?? null,
        tax_reported: !!b.taxReported,
        developer: b.developer ?? null,
        manager: b.manager ?? null,
        managed_start_date: nullableDate(b.managedStartDate),
        managed_end_date: nullableDate(b.managedEndDate),
        fee_type: b.feeType ?? 'fixed',
        fee_config: Object.fromEntries(Object.entries(b.feeConfig ?? {}).filter(([key]) => key !== 'pettyCashMonthlyBudget')),
        energy_mode: b.energyMode ?? null,
        // 共居模式 inline 屋主 (代管模式走 owner_id)
        owner_name: b.ownerName ?? '',
        owner_gender: b.ownerGender ?? '',
        owner_phone: b.ownerPhone ?? '',
        owner_email: b.ownerEmail ?? '',
        owner_line_id: b.ownerLineId ?? ''
    }),
    property: p => ({
        id: p.id,
        building_id: p.buildingId ?? null,
        name: p.name,
        address: p.address ?? null,
        status: p.status ?? null,
        rent: p.rent != null ? Number(p.rent) : null,
        tenant: p.tenant ?? null,
        contract_id: p.contractId ?? null,
        contract_end: nullableDate(p.contractEnd),
        room_number: p.roomNumber != null ? Number(p.roomNumber) : null,
        bed_letter: p.bedLetter ?? null,
        gender: p.gender ?? null,
        capacity: p.capacity != null ? Number(p.capacity) : null
    }),
    tenant: t => ({
        id: t.id,
        name: t.name,
        phone: t.phone ?? null,
        email: t.email ?? null,
        current_property: t.currentProperty ?? null,
        status: t.status ?? null,
        emergency_contact: t.emergencyContact ?? null,
        rent_subsidy_intent: t.rentSubsidyIntent || null,
        sublease_registration_status: t.subleaseRegistrationStatus || null,
        source: t.source ?? null,
        line_user_id: t.lineUserId ?? null,
        line_display_name: t.lineDisplayName ?? null,
        line_picture_url: t.linePictureUrl ?? null,
        line_bound_at: nullableDate(t.lineBoundAt),
        note: t.note ?? null,
        id_card_front_path: t.idCardFrontPath ?? null,
        id_card_back_path: t.idCardBackPath ?? null,
        id_card_uploaded_at: nullableDate(t.idCardUploadedAt),
        id_card_status: t.idCardStatus ?? (t.idCardFrontPath ? 'uploaded' : 'missing'),
        id_card_fallback_declared_at: nullableDate(t.idCardFallbackDeclaredAt)
    }),
    contract: c => ({
        id: c.id,
        property_id: c.propertyId ?? null,
        property_name: c.propertyName ?? null,
        tenant: c.tenant ?? null,
        sign_date: nullableDate(c.signDate),
        start_date: nullableDate(c.startDate),
        end_date: nullableDate(c.endDate),
        term_months: c.termMonths ?? null,
        status: c.status ?? null,
        amount: c.amount ?? null,
        deposit_amount: c.depositAmount ?? 0,
        parent_contract_id: c.parentContractId ?? null,
        renewal_state: c.renewalState ?? 'active',
        snooze_until: nullableDate(c.snoozeUntil),
        signed_file_url: c.signedFileUrl ?? null,
        terminated_date: nullableDate(c.terminatedDate),
        decision_taken_at: nullableDate(c.decisionTakenAt),
        decision_note: c.decisionNote ?? null,
        payment_channel: c.paymentChannel ?? 'self',
        platform_name: c.paymentChannel === 'platform' ? (c.platformName ?? null) : null,
        contract_sent_at: nullableDate(c.contractSentAt),
        pending_termination_date: nullableDate(c.pendingTerminationDate),
        bundle_parent_contract_id: c.bundleParentContractId ?? null,
        bundle_original_amount: c.bundleOriginalAmount ?? null,
        // 續租意願 (LINE 自動詢問)
        renew_intent: c.renewIntent ?? null,
        renew_asked_at: nullableDate(c.renewAskedAt),
        renew_response_at: nullableDate(c.renewResponseAt),
        renew_note: c.renewNote ?? null,
        // === 代管合約欄位 (R4 / sql/23-contract-types-2026-06-17.sql) ===
        // contract_type: 'cohousing' | 'managed-owner' | 'managed-tenant'
        contract_type: c.contractType ?? 'cohousing',
        owner_id: c.ownerId ?? null,        // 代管時關聯到 owners.id
        lessor_name: c.lessorName ?? null,  // 住客合約「出租人」欄位 (可填我們 / 屋主名義)
        building_id: c.buildingId ?? null   // 代管房子 building (cohousing 可從 property 推回)
    }),
    invoice: i => ({
        id: i.id,
        contract_id: i.contractId ?? null,
        direction: i.direction,
        building_id: i.buildingId ?? null,
        property_name: i.propertyName ?? null,
        tenant: i.tenant ?? null,
        type: i.type,
        amount: i.amount,
        due_date: nullableDate(i.dueDate),
        status: i.status ?? null,
        paid_date: nullableDate(i.paidDate),
        period_start: nullableDate(i.periodStart),
        period_end: nullableDate(i.periodEnd),
        note: i.note ?? null,
        bank_last5: i.bankLast5 ?? null,
        bank_verified: i.bankVerified ?? false,
        discount: i.discount ?? 0,
        discount_reason: i.discountReason ?? null,
        paid_amount: i.paidAmount ?? 0,
        payment_method: i.paymentMethod ?? null,
        bundle_audit_ignored: !!i.bundleAuditIgnored
    }),
    maintenance: m => ({
        id: m.id,
        property_name: m.propertyName ?? null,
        building_id: m.buildingId ?? null,
        issue: m.issue ?? null,
        reporter: m.reporter ?? null,
        report_date: nullableDate(m.reportDate),
        status: m.status ?? null,
        cost: m.cost ?? null
    }),
    checkin: c => ({
        id: c.id,
        tenant_name: c.tenantName ?? null,
        property_name: c.propertyName ?? null,
        scheduled_date: nullableDate(c.scheduledDate),
        status: c.status ?? null,
        tasks: c.tasks ?? null
    }),
    invoiceType: it => ({
        id: it.id,
        name: it.name,
        direction: it.direction,
        is_recurring: it.isRecurring ?? false,
        note: it.note ?? null
    }),
    tenantSource: s => ({
        id: s.id,
        name: s.name,
        note: s.note ?? null
    }),
    paymentMethod: p => ({
        id: p.id,
        name: p.name,
        note: p.note ?? null
    }),
    contractTemplate: ct => ({
        building_id: ct.buildingId,
        file_name: ct.fileName ?? null,
        pdf_base64: ct.pdfBase64 ?? null,
        uploaded_at: nullableDate(ct.uploadedAt)
    }),
    rentRule: r => ({
        id: r.id,
        name: r.name ?? '',
        amount: Number(r.amount) || 0,
        months: Array.isArray(r.months) ? r.months : [],
        building_ids: Array.isArray(r.buildingIds) ? r.buildingIds : [],
        enabled: r.enabled !== false,
        note: r.note ?? ''
    }),
    // === 代管模式 ===
    owner: o => ({
        id: o.id,
        name: o.name,
        gender: o.gender ?? '',
        phone: o.phone ?? '',
        email: o.email ?? '',
        line_id: o.lineId ?? '',
        source: o.source ?? '員工面談',
        how_known: o.howKnown ?? '',
        how_known_other: o.howKnownOther ?? '',
        note: o.note ?? '',
        status: o.status ?? 'active',
        submitted_at: nullableDate(o.submittedAt),
        reviewed_by: o.reviewedBy ?? null,
        reviewed_at: nullableDate(o.reviewedAt)
    }),
    deposit: d => ({
        id: d.id,
        contract_id: d.contractId ?? null,
        tenant_name: d.tenantName ?? '',
        property_name: d.propertyName ?? '',
        building_id: d.buildingId ?? null,
        amount: Number(d.amount) || 0,
        holder: d.holder ?? 'pms',
        collected_date: nullableDate(d.collectedDate),
        transferred_date: nullableDate(d.transferredDate),
        note: d.note ?? ''
    }),
    settlement: s => ({
        id: s.id,
        owner_id: s.ownerId ?? null,
        building_id: s.buildingId ?? null,
        month: s.month,
        items: s.items ?? [],
        owner_receivable: Number(s.ownerReceivable) || 0,
        deposit_collected_this_month: Number(s.depositCollectedThisMonth) || 0,
        deposit_transferred_this_month: Number(s.depositTransferredThisMonth) || 0,
        owner_holding_deposit_total: Number(s.ownerHoldingDepositTotal) || 0,
        status: s.status ?? 'draft',
        sent_at: nullableDate(s.sentAt)
    })
};

// === DB → JS ===
export const fromDb = {
    building: r => ({
        id: r.id,
        name: r.name,
        baseAddress: r.base_address,
        group: r.group,
        status: r.status,
        note: r.note,
        // 代管 + 房屋資料 擴充欄位
        mode: r.mode ?? 'cohousing',
        ownerId: r.owner_id ?? null,
        layout: r.layout ?? null,
        areaSize: r.area_size != null ? Number(r.area_size) : null,
        monthlyRent: r.monthly_rent != null ? Number(r.monthly_rent) : null,
        rentIncludesTax: !!r.rent_includes_tax,
        rentTerm: r.rent_term ?? null,
        taxReported: !!r.tax_reported,
        developer: r.developer ?? null,
        manager: r.manager ?? null,
        managedStartDate: r.managed_start_date ?? null,
        managedEndDate: r.managed_end_date ?? null,
        feeType: r.fee_type ?? 'fixed',
        feeConfig: Object.fromEntries(Object.entries(r.fee_config ?? {}).filter(([key]) => key !== 'pettyCashMonthlyBudget')),
        energyMode: r.energy_mode ?? null,
        ownerName: r.owner_name ?? '',
        ownerGender: r.owner_gender ?? '',
        ownerPhone: r.owner_phone ?? '',
        ownerEmail: r.owner_email ?? '',
        ownerLineId: r.owner_line_id ?? ''
    }),
    property: r => ({
        id: r.id,
        buildingId: r.building_id,
        name: r.name,
        address: r.address,
        status: r.status,
        rent: r.rent,
        tenant: r.tenant,
        contractId: r.contract_id,
        contractEnd: r.contract_end,
        roomNumber: r.room_number,
        bedLetter: r.bed_letter,
        gender: r.gender,
        capacity: r.capacity
    }),
    tenant: r => ({
        id: r.id,
        name: r.name,
        phone: r.phone,
        email: r.email,
        currentProperty: r.current_property,
        status: r.status,
        emergencyContact: r.emergency_contact,
        rentSubsidyIntent: r.rent_subsidy_intent ?? null,
        subleaseRegistrationStatus: r.sublease_registration_status ?? null,
        source: r.source,
        lineUserId: r.line_user_id,
        lineDisplayName: r.line_display_name,
        linePictureUrl: r.line_picture_url,
        lineBoundAt: r.line_bound_at,
        note: r.note,
        idCardFrontPath: r.id_card_front_path,
        idCardBackPath: r.id_card_back_path,
        idCardUploadedAt: r.id_card_uploaded_at,
        idCardStatus: r.id_card_status || (r.id_card_front_path ? 'uploaded' : 'missing'),
        idCardFallbackDeclaredAt: r.id_card_fallback_declared_at,
        createdAt: r.created_at,
        updatedAt: r.updated_at
    }),
    contract: r => ({
        id: r.id,
        propertyId: r.property_id,
        propertyName: r.property_name,
        tenant: r.tenant,
        signDate: r.sign_date,
        startDate: r.start_date,
        endDate: r.end_date,
        termMonths: r.term_months,
        status: r.status,
        amount: r.amount,
        depositAmount: r.deposit_amount,
        parentContractId: r.parent_contract_id,
        renewalState: r.renewal_state,
        snoozeUntil: r.snooze_until,
        signedFileUrl: r.signed_file_url,
        terminatedDate: r.terminated_date,
        decisionTakenAt: r.decision_taken_at,
        decisionNote: r.decision_note,
        paymentChannel: r.payment_channel ?? 'self',
        platformName: r.platform_name,
        contractSentAt: r.contract_sent_at,
        pendingTerminationDate: r.pending_termination_date,
        bundleParentContractId: r.bundle_parent_contract_id,
        bundleOriginalAmount: r.bundle_original_amount,
        renewIntent: r.renew_intent,
        renewAskedAt: r.renew_asked_at,
        renewResponseAt: r.renew_response_at,
        renewNote: r.renew_note,
        // === 代管合約 (R4) ===
        contractType: r.contract_type ?? 'cohousing',
        ownerId: r.owner_id,
        lessorName: r.lessor_name,
        buildingId: r.building_id
    }),
    invoice: r => ({
        id: r.id,
        contractId: r.contract_id,
        direction: r.direction,
        buildingId: r.building_id,
        propertyName: r.property_name,
        tenant: r.tenant,
        type: r.type,
        amount: r.amount,
        dueDate: r.due_date,
        status: r.status,
        paidDate: r.paid_date,
        periodStart: r.period_start,
        periodEnd: r.period_end,
        note: r.note,
        bankLast5: r.bank_last5,
        bankVerified: r.bank_verified,
        discount: r.discount ?? 0,
        discountReason: r.discount_reason,
        paidAmount: r.paid_amount ?? 0,
        paymentMethod: r.payment_method,
        bundleAuditIgnored: !!r.bundle_audit_ignored,
        createdAt: r.created_at,
        updatedAt: r.updated_at
    }),
    maintenance: r => ({
        id: r.id,
        propertyName: r.property_name,
        buildingId: r.building_id,
        issue: r.issue,
        reporter: r.reporter,
        reportDate: r.report_date,
        status: r.status,
        cost: r.cost
    }),
    checkin: r => ({
        id: r.id,
        tenantName: r.tenant_name,
        propertyName: r.property_name,
        scheduledDate: r.scheduled_date,
        status: r.status,
        tasks: r.tasks
    }),
    invoiceType: r => ({
        id: r.id,
        name: r.name,
        direction: r.direction,
        isRecurring: r.is_recurring,
        note: r.note
    }),
    tenantSource: r => ({
        id: r.id,
        name: r.name,
        note: r.note
    }),
    paymentMethod: r => ({
        id: r.id,
        name: r.name,
        note: r.note
    }),
    rentRule: r => ({
        id: r.id,
        name: r.name,
        amount: Number(r.amount) || 0,
        months: Array.isArray(r.months) ? r.months : [],
        buildingIds: Array.isArray(r.building_ids) ? r.building_ids : [],
        enabled: r.enabled !== false,
        note: r.note ?? ''
    }),
    contractTemplate: r => {
        const template = {
            buildingId: r.building_id,
            fileName: r.file_name,
            uploadedAt: r.uploaded_at,
            updatedAt: r.updated_at
        };
        // 一般同步刻意不查 1–4 MB 的 pdf_base64。只有按下產生／檢查合約時，
        // contractTemplateLoader 才會按館別載入；若查詢真的有帶此欄位才更新記憶體。
        if (Object.prototype.hasOwnProperty.call(r, 'pdf_base64')) {
            template.pdfBase64 = r.pdf_base64;
            template.pdfLoaded = Boolean(r.pdf_base64);
        }
        return template;
    },
    // === 代管模式 (sql/20-managed-mode-schema-2026-06-17.sql) ===
    owner: r => ({
        id: r.id,
        name: r.name,
        gender: r.gender ?? '',
        phone: r.phone ?? '',
        email: r.email ?? '',
        lineId: r.line_id ?? '',
        source: r.source ?? '員工面談',
        howKnown: r.how_known ?? '',
        howKnownOther: r.how_known_other ?? '',
        note: r.note ?? '',
        status: r.status ?? 'active',
        submittedAt: r.submitted_at,
        reviewedBy: r.reviewed_by ?? null,
        reviewedAt: r.reviewed_at ?? null
    }),
    deposit: r => ({
        id: r.id,
        contractId: r.contract_id ?? null,
        tenantName: r.tenant_name ?? '',
        propertyName: r.property_name ?? '',
        buildingId: r.building_id ?? null,
        amount: Number(r.amount) || 0,
        holder: r.holder ?? 'pms',
        collectedDate: r.collected_date,
        transferredDate: r.transferred_date,
        note: r.note ?? ''
    }),
    settlement: r => ({
        id: r.id,
        ownerId: r.owner_id ?? null,
        buildingId: r.building_id ?? null,
        month: r.month,
        items: Array.isArray(r.items) ? r.items : (r.items ? r.items : []),
        ownerReceivable: Number(r.owner_receivable) || 0,
        depositCollectedThisMonth: Number(r.deposit_collected_this_month) || 0,
        depositTransferredThisMonth: Number(r.deposit_transferred_this_month) || 0,
        ownerHoldingDepositTotal: Number(r.owner_holding_deposit_total) || 0,
        status: r.status ?? 'draft',
        sentAt: r.sent_at,
        createdAt: r.created_at
    })
};

// === 表清單 (依 FK 依賴順序，buildings 在前；contract_templates 因有大欄位另外標記) ===
// src: mockData 的 key (camelCase) / table: Supabase table name (snake_case)
export const TABLES = [
    { key: 'buildings',          src: 'buildings',         pk: 'id',          toDb: toDb.building,         fromDb: fromDb.building,         large: false },
    { key: 'tenants',            src: 'tenants',           pk: 'id',          toDb: toDb.tenant,           fromDb: fromDb.tenant,           large: false },
    { key: 'properties',         src: 'properties',        pk: 'id',          toDb: toDb.property,         fromDb: fromDb.property,         large: false },
    { key: 'contracts',          src: 'contracts',         pk: 'id',          toDb: toDb.contract,         fromDb: fromDb.contract,         large: false },
    { key: 'invoices',           src: 'invoices',          pk: 'id',          toDb: toDb.invoice,          fromDb: fromDb.invoice,          large: false },
    { key: 'maintenances',       src: 'maintenances',      pk: 'id',          toDb: toDb.maintenance,      fromDb: fromDb.maintenance,      large: false },
    { key: 'checkins',           src: 'checkins',          pk: 'id',          toDb: toDb.checkin,          fromDb: fromDb.checkin,          large: false },
    { key: 'invoice_types',      src: 'invoiceTypes',      pk: 'id',          toDb: toDb.invoiceType,      fromDb: fromDb.invoiceType,      large: false },
    { key: 'tenant_sources',     src: 'tenantSources',     pk: 'id',          toDb: toDb.tenantSource,     fromDb: fromDb.tenantSource,     large: false },
    { key: 'payment_methods',    src: 'paymentMethods',    pk: 'id',          toDb: toDb.paymentMethod,    fromDb: fromDb.paymentMethod,    large: false },
    { key: 'rent_rules',         src: 'rentRules',         pk: 'id',          toDb: toDb.rentRule,         fromDb: fromDb.rentRule,         large: false },
    { key: 'contract_templates', src: 'contractTemplates', pk: 'building_id', toDb: toDb.contractTemplate, fromDb: fromDb.contractTemplate, large: true  },
    // === 代管模式 (sql/20-managed-mode-schema-2026-06-17.sql) ===
    { key: 'owners',             src: 'owners',            pk: 'id',          toDb: toDb.owner,            fromDb: fromDb.owner,            large: false },
    { key: 'deposits',           src: 'deposits',          pk: 'id',          toDb: toDb.deposit,          fromDb: fromDb.deposit,          large: false },
    { key: 'settlements',        src: 'settlements',       pk: 'id',          toDb: toDb.settlement,       fromDb: fromDb.settlement,       large: false }
];

export const SMALL_TABLES = TABLES.filter(t => !t.large);
export const LARGE_TABLES = TABLES.filter(t => t.large);
