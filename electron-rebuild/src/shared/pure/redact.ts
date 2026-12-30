// src/shared/pure/redact.ts — log redaction (LG-5, SEC-17).
// Logs hold no credentials, element text, message args or URL query strings.
// URLs are logged as origin + path only.

/** Strip query/fragment from a URL for logging. Unparsable -> '[url]'. */
export function safeUrl(raw: string): string {
  try {
    const u = new URL(raw);
    return u.origin + u.pathname;
  } catch {
    return '[url]';
  }
}

/** Truncate long strings (util.go trunc). */
export function trunc(s: string, n: number): string {
  if (s.length <= n) return s;
  return s.slice(0, n - 1) + '...';
}

/** Scrub obvious phone-number-shaped digits from free-form log text. */
export function redactDigits(s: string): string {
  // 11-digit phone-like sequences (the SportyBet phone format) -> ***
  return s.replace(/\b\d{10,11}\b/g, '***');
}
