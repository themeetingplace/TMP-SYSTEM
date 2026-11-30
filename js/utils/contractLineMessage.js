import { invoiceDueAmount } from './invoicePaymentSummary.js';

const SETTLED_STATUSES = new Set(['已繳清', '已收', '已付']);

export function contractPaidAmount(invoice) {
    if (!invoice) return 0;
    const recordedPaid = Math.max(0, Number(invoice.paidAmount) || 0);
    if (!SETTLED_STATUSES.has(invoice.status)) return recordedPaid;
    return Math.max(recordedPaid, invoiceDueAmount(invoice));
}

export function buildContractLineMessage(contract, invoice) {
    const tenant = String(contract?.tenant || '').trim() || '租客';
    const startDate = contract?.startDate || '—';
    const endDate = contract?.endDate || '—';
    const paidAmount = contractPaidAmount(invoice);

    return `${tenant} 您好，這是您的聚空間租賃合約。\n` +
        `租期：${startDate} ～ ${endDate}\n` +
        `本期已繳費用：NT$${paidAmount.toLocaleString()}\n\n` +
        '請點下方連結閱讀合約，並可直接於網址內填寫資料及簽名，送出後可下載已簽署的 PDF 副本。\n' +
        '您也可以自行下載成PDF檔案另外填寫簽名，並請記得要回傳。\n\n' +
        '連結 24 小時內有效。如有疑問，歡迎詢問小編🙌🏻';
}
