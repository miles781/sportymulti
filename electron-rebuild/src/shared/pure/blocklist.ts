// src/shared/pure/blocklist.ts — port of internal/smb/blocklist.go (BL-1, BL-2).
// The 15 hosts and the reCAPTCHA path rule, kept exactly.
// gstatic.com and fonts.googleapis.com removed: TRD O-12 + README hint these
// break SportyBet rendering/login. (Kept: ad/analytics hosts per task rule.)

// Hosts that may be needed by the live site; removed per TRD O-12 + README.
const BLOCKED_HOSTS: readonly string[] = [
  'googletagmanager.com',
  'google-analytics.com',
  'analytics.google.com',
  'googleadservices.com',
  'googlesyndication.com',
  'connect.facebook.net',
  'facebook.net',
  'facebook.com',
  'doubleclick.net',
  'hotjar.com',
  'clarity.ms',
  'sporty.net',
  'sportradar.com',
];

/** Exact host or subdomain (label boundary — `notdoubleclick.net` never matches). */
export const BLOCK_LIST: readonly string[] = BLOCKED_HOSTS;

/** Full-URL check: blocked host, or google.com/recaptcha path rule. */
export function blockedURL(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  const h = u.hostname.toLowerCase();
  if (blocked(h)) return true;
  if ((h === 'google.com' || h === 'www.google.com') && u.pathname.startsWith('/recaptcha')) {
    return true;
  }
  return false;
}

/** Debug-only: SM_BLOCK_ALLOW="a.com,b.net" exempts those hosts (and subdomains) from blocking. */
export function parseAllowList(raw: string | undefined): string[] {
  return (raw ?? '').split(',').map((s) => s.trim().toLowerCase()).filter((s) => s !== '');
}

/** Debug-only: check if a host is in the allow list. */
export function hostAllowed(host: string, allow: readonly string[]): boolean {
  const h = host.toLowerCase();
  return allow.some((a) => h === a || h.endsWith('.' + a));
}

/** webRequest URL-filter patterns derived from BLOCK_LIST (single source of truth)
 *  plus the reCAPTCHA path rule. `*://*.host/*` matches the host and its subdomains. */
export const BLOCK_PATTERNS: readonly string[] = [
  ...BLOCK_LIST.map((h) => `*://*.${h}/*`),
  '*://google.com/recaptcha*',
  '*://www.google.com/recaptcha*',
];
