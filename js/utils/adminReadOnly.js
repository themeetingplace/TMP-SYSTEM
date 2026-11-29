export const ADMIN_DEFAULT_VIEW = 'properties';
export const ADMIN_VIEWS = new Set([
    'properties', 'occupancy', 'contracts', 'finance', 'unsettled',
    'maintenance', 'tenants', 'reports'
]);

export function isReadOnlyAdmin() {
    return typeof window !== 'undefined' && window.__currentRole === 'admin';
}
