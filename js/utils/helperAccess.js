export function isHelper() {
    return typeof window !== 'undefined' && window.__currentRole === 'helper';
}

export function canHelperView(...keys) {
    return !isHelper() || keys.some(key => window.__helperViews?.includes(key));
}

export function isOperationsReadOnly() {
    return typeof window !== 'undefined' && ['helper', 'admin'].includes(window.__currentRole);
}
