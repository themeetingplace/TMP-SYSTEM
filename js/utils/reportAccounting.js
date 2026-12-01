import { invoiceActualAmount } from '../data.js';

export function isBonusType(type) {
    return /紅利/.test(type || '');
}

// 報表以負房租收入呈現退款，保留原始帳單的退款類型及支出方向。
export function asReportInvoice(invoice) {
    if (invoice.direction !== 'out' || !['退款', '房租退款'].includes(invoice.type)) return invoice;
    return {
        ...invoice,
        direction: 'in',
        type: '房租',
        paidAmount: -invoiceActualAmount(invoice)
    };
}
