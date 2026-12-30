// src/shared/pure/urlpolicy.ts — port of internal/smb/urlpolicy.go (NV-1).
// The AC says: port the existing test table verbatim (test/unit/pure-urlpolicy.test.ts).

/** Canonicalize a user-entered URL; '' means rejected. http/https only. */
export function normalizeURL(raw: string): string {
  let s = raw.trim();
  if (s === '') return '';
  if (!s.includes('://')) s = 'https://' + s;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return '';
  }
  if (u.host === '') return '';
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
  return u.toString();
}

/** True when the URL can be loaded in a pane (SEC-5): http/https, host not empty. */
export function isLoadableURL(raw: string): boolean {
  try {
    const u = new URL(raw);
    return (u.protocol === 'http:' || u.protocol === 'https:') && u.host !== '';
  } catch {
    return false;
  }
}
