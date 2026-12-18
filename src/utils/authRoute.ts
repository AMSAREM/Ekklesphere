export type AuthTabMode = 'login' | 'org_signup';
export type PublicLegalPage = 'privacy' | 'terms' | 'data-deletion';

/**
 * Resolves the intended UnifiedAuthScreen tab from a URL pathname and query string.
 * Supports:
 * - /app?auth=login, /login, /signin -> 'login'
 * - /app?auth=signup, /app?auth=register, /signup, /register, /app?auth=org_signup, /app?auth=org, /app?auth=trial -> 'org_signup'
 */
export function resolveAuthTabFromLocation(
  pathname: string = typeof window !== 'undefined' ? window.location.pathname : '/app',
  search: string = typeof window !== 'undefined' ? window.location.search : ''
): AuthTabMode {
  const normalizedPath = pathname.toLowerCase().replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(search);
  const authParam = (params.get('auth') || params.get('tab') || '').trim().toLowerCase();

  if (
    authParam === 'org_signup' ||
    authParam === 'org-signup' ||
    authParam === 'org' ||
    authParam === 'trial' ||
    authParam === 'organisation' ||
    authParam === 'organization' ||
    authParam === 'signup' ||
    authParam === 'sign-up' ||
    authParam === 'register' ||
    normalizedPath === '/signup' ||
    normalizedPath === '/register'
  ) {
    return 'org_signup';
  }

  if (
    authParam === 'login' ||
    authParam === 'signin' ||
    authParam === 'sign-in' ||
    normalizedPath === '/login' ||
    normalizedPath === '/signin'
  ) {
    return 'login';
  }

  return 'login';
}

/**
 * Resolves a public legal / compliance route (/privacy, /terms, /data-deletion).
 */
export function resolvePublicLegalPageFromLocation(
  pathname: string = typeof window !== 'undefined' ? window.location.pathname : '/',
  search: string = typeof window !== 'undefined' ? window.location.search : ''
): PublicLegalPage | null {
  const normalizedPath = pathname.toLowerCase().replace(/\/+$/, '') || '/';
  if (normalizedPath === '/privacy' || normalizedPath === '/privacy-policy') {
    return 'privacy';
  }
  if (normalizedPath === '/terms' || normalizedPath === '/terms-of-service') {
    return 'terms';
  }
  if (normalizedPath === '/data-deletion' || normalizedPath === '/deletion') {
    return 'data-deletion';
  }

  if (normalizedPath === '/' || normalizedPath === '/legal') {
    const params = new URLSearchParams(search);
    const legalParam = (params.get('legal') || '').trim().toLowerCase();
    if (legalParam === 'privacy' || legalParam === 'privacy-policy') return 'privacy';
    if (legalParam === 'terms' || legalParam === 'terms-of-service') return 'terms';
    if (legalParam === 'data-deletion' || legalParam === 'deletion') return 'data-deletion';
  }

  return null;
}

/**
 * Returns true when the current URL should display the public marketing landing page at '/'.
 */
export function isPublicLandingLocation(
  pathname: string = typeof window !== 'undefined' ? window.location.pathname : '/',
  search: string = typeof window !== 'undefined' ? window.location.search : ''
): boolean {
  if (resolvePublicLegalPageFromLocation(pathname, search)) return false;
  const normalizedPath = pathname.toLowerCase();
  if (normalizedPath !== '/' && normalizedPath !== '') return false;
  const params = new URLSearchParams(search);
  if (params.has('view') || params.has('auth') || params.has('checkin')) return false;
  return true;
}

/**
 * Validates that an incoming navigation target from the landing iframe is a safe same-origin app route.
 */
export function isSafeAppRouteTarget(target: unknown): target is string {
  if (typeof target !== 'string') return false;
  const trimmed = target.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return false;
  const pathOnly = trimmed.split(/[?#]/)[0].toLowerCase().replace(/\/+$/, '') || '/';
  return (
    pathOnly === '/' ||
    pathOnly === '/app' ||
    pathOnly === '/login' ||
    pathOnly === '/signin' ||
    pathOnly === '/signup' ||
    pathOnly === '/register' ||
    pathOnly === '/creator' ||
    pathOnly === '/console' ||
    pathOnly === '/portal' ||
    pathOnly === '/privacy' ||
    pathOnly === '/privacy-policy' ||
    pathOnly === '/terms' ||
    pathOnly === '/terms-of-service' ||
    pathOnly === '/data-deletion' ||
    pathOnly === '/deletion'
  );
}
