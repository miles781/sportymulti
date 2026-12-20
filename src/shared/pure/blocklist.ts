// src/shared/pure/blocklist.ts — port of internal/smb/blocklist.go (BL-1, BL-2).
// The 15 hosts and the reCAPTCHA path rule, kept exactly.

export const BLOCK_LIST: readonly string[] = [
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
  'gstatic.com',
  'fonts.googleapis.com',
  'sporty.net',
  'sportradar.com',
];

/** Exact host or subdomain (label boundary — `notdoubleclick.net` never matches). */
export function blocked(host: string): boolean {
  if (host === '') return false;
  for (const b of BLOCK_LIST) {
    if (host === b) return true;
    if (host.length > b.length && host.endsWith('.' + b)) return true;
  }
  return false;
}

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
