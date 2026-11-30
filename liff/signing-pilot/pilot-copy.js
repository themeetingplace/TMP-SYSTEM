const text = {
    pageTitle: ['手機簽署測試｜聚空間', 'Online signing test | The Meeting Place'],
    language: ['顯示語言', 'Display language'],
    verifyTitle: ['確認 LINE 帳號', 'Verify your LINE account'],
    verifying: ['正在確認測試權限…', 'Checking your access…'],
    retry: ['重新驗證', 'Try again'],
    progressLabel: ['簽署進度', 'Signing progress'],
    fillStep: ['填寫與簽名', 'Fill & sign'],
    reviewStep: ['確認送出', 'Review'],
    doneStep: ['完成', 'Done'],
    reviewTitle: ['線上電子簽約', 'Sign your lease online'],
    welcome: ['感謝您選擇聚空間，祝您在這裡住得舒適自在。', 'Thank you for choosing The Meeting Place. We hope you feel at home here.'],
    instructions: ['請先閱讀合約，再完成線上簽署。如有任何疑問，歡迎透過 LINE 聯繫小編。', 'Please read your lease and sign it online. If you have any questions, message our team on LINE.'],
    testCaption: ['C576 續租合約 · 測試可使用虛構資料及暱稱', 'Lease renewal C576 · You can use sample details and a nickname for this test.'],
    paperInstructions: ['點選合約上的欄位', 'Tap a field on the lease'],
    zoomIn: ['放大查看', 'Zoom in'],
    zoomOut: ['還原寬度', 'Fit to width'],
    paperLabel: ['完整測試合約', 'Full test lease'],
    paperNavigation: ['合約翻頁', 'Lease pages'],
    previous: ['‹ 上一頁', '‹ Previous'],
    next: ['下一頁 ›', 'Next ›'],
    nextField: ['下一個欄位 →', 'Next field →'],
    prepareReview: ['確認填寫內容', 'Review your completed lease'],
    printDownload: ['下載成 PDF 檔', 'Download PDF'],
    printHint: ['可自行列印填寫紙本。', 'Print it if you prefer to fill it in by hand.'],
    confirmTitle: ['確認測試合約', 'Review your test lease'],
    confirmHint: ['確認下方 PDF 中的資料、簽名和日期。', 'Check your details, signatures and dates in the PDF below.'],
    confirmPreview: ['簽署完成預覽', 'Signed PDF preview'],
    confirmLabel: ['填寫及簽名完成的合約預覽', 'Preview of your filled and signed lease'],
    confirmNavigation: ['確認版合約翻頁', 'Preview pages'],
    consent: ['我已閱讀這份測試合約，並同意使用電子方式簽署。', 'I have read this test lease and agree to sign it electronically.'],
    submit: ['確認簽署並送出', 'Confirm and submit'],
    edit: ['回合約查看或修改', 'Back to edit the lease'],
    doneTitle: ['測試簽署完成', 'Test signing complete'],
    doneHint: ['填寫內容和簽名已放入合約原頁，可查看或下載測試副本。', 'Your details and signatures are on the original lease pages. You can open or download your test copy.'],
    doneLabel: ['已簽測試合約', 'Signed test lease'],
    doneNavigation: ['簽署副本翻頁', 'Signed lease pages'],
    doneDownload: ['下載 PDF 副本', 'Download signed PDF'],
    doneOpen: ['開啟 PDF', 'Open PDF'],
    padLabel: ['手寫簽名區', 'Signature pad'],
    padInstructions: ['用手指在框內簽名', 'Sign in the box with your finger'],
    clear: ['清除重簽', 'Clear'],
    cancel: ['取消', 'Cancel'],
    save: ['填入合約', 'Save'],
    saveSignature: ['將簽名填入合約', 'Save signature'],
    saveNext: ['填入並到下一格', 'Save & next'],
    required: ['必填', 'Required'],
    optional: ['選填', 'Optional'],
    filled: ['已填寫', 'Completed'],
    tapToSign: ['點此簽名', 'Tap to sign'],
    pickDate: ['選擇日期', 'Select date'],
    pageNumber: [number => `測試合約第 ${number} 頁`, number => `Test lease, page ${number}`],
    fieldProgress: [(count, total) => `已完成 ${count} / ${total} 個必填欄位`, (count, total) => `${count} of ${total} required fields complete`],
    loadingPreview: ['正在準備簽署後的 PDF 預覽…', 'Preparing your signed PDF preview…'],
    savingPdf: ['正在確認並儲存剛才預覽的 PDF…', 'Saving the PDF you just reviewed…'],
    pageFailed: ['無法顯示這一頁，請切換頁碼重試。', 'This page could not load. Change pages and try again.'],
    fieldFailed: ['無法開啟欄位，請切換頁碼後再試。', 'This field could not open. Change pages and try again.'],
    missingValue: ['請填寫這個欄位。', 'Please fill in this field.'],
    invalidValue: ['請檢查這個欄位的格式。', 'Please check the format of this field.'],
    invalidEmail: ['請輸入有效的 Email。', 'Please enter a valid email address.'],
    badPreview: ['無法驗證 PDF 預覽，請重試。', 'We could not verify the PDF preview. Please try again.'],
    previewFailed: ['暫時無法預覽 PDF，請重試。', 'The PDF preview is unavailable. Please try again.'],
    saveFailed: ['暫時無法產生副本，請稍後重試。', 'We could not save your copy. Please try again shortly.'],
    lineUnavailable: ['暫時無法連線 LINE，請重新開啟連結。', 'Could not connect to LINE. Please reopen the link.'],
    layoutUnavailable: ['暫時無法確認合約版型，請重試。', 'We could not load the lease fields. Please try again.'],
    accessFailed: ['暫時無法開啟簽署測試。', 'The signing test could not open. Please try again.'],
    serverError: [message => message || '目前無法連接簽署測試，請稍後再試。', (_, messageEn) => messageEn || 'The signing service is unavailable. Please try again shortly.'],
};

const preferenceKey = 'pms-signing-language';
const live = new URLSearchParams(location.search).has('invite');
const liveText = {
    pageTitle: ['線上電子簽約｜聚空間', 'Sign your lease online | The Meeting Place'],
    verifying: ['正在確認簽署權限…', 'Checking your signing access…'],
    testCaption: ['租賃合約', 'Lease agreement'],
    contractCaption: [id => `合約 ${id}`, id => `Lease ${id}`],
    paperLabel: ['完整合約', 'Full lease'],
    confirmTitle: ['確認簽署內容', 'Review your signed lease'],
    consent: ['我已閱讀本合約，並同意以電子方式簽署及送出。', 'I have read this lease and agree to sign and submit it electronically.'],
    doneTitle: ['已送出簽署檔', 'Signed lease submitted'],
    doneHint: ['我們已收到您的簽署檔，將確認後歸檔。您可以下載 PDF 副本留存。', 'We received your signed lease and will review it before filing it. You can download a PDF copy for your records.'],
    doneLabel: ['已簽署的合約', 'Signed lease'],
    pageNumber: [number => `合約第 ${number} 頁`, number => `Lease, page ${number}`],
    accessFailed: ['暫時無法開啟簽署頁面，請重試。', 'The signing page could not open. Please try again.'],
};
const copyArgs = new WeakMap();
let language = 'zh-Hant-TW';
try {
    if (localStorage.getItem(preferenceKey) === 'en') language = 'en';
} catch {
    // The language switch still works in this tab when storage is unavailable.
}

export function setLanguage(next) {
    language = next;
    document.documentElement.lang = language;
    try { localStorage.setItem(preferenceKey, language); } catch { /* optional preference */ }
    for (const button of document.querySelectorAll('[data-language]')) {
        button.setAttribute('aria-pressed', String(button.dataset.language === language));
    }
    for (const node of document.querySelectorAll('[data-copy]')) {
        node.textContent = translate(node.dataset.copy, ...(copyArgs.get(node) ?? []));
    }
    for (const node of document.querySelectorAll('[data-label]')) {
        node.setAttribute('aria-label', translate(node.dataset.label, ...(copyArgs.get(node) ?? [])));
    }
}

export function currentLanguage() {
    return language;
}

export function translate(key, ...args) {
    const copy = (live && liveText[key]) || text[key];
    const value = copy[language === 'en' ? 1 : 0];
    return typeof value === 'function' ? value(...args) : value;
}

export function fieldLabel(field) {
    return language === 'en' ? field.labelEn || field.label : field.label;
}

export function writeText(node, key, ...args) {
    node.dataset.copy = key;
    copyArgs.set(node, args);
    node.textContent = translate(key, ...args);
}

export function writeLabel(node, key, ...args) {
    node.dataset.label = key;
    copyArgs.set(node, args);
    node.setAttribute('aria-label', translate(key, ...args));
}
