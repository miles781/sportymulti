// src/shared/pure/money.ts — one money formatter (CO-14, UI-12).
// Fixes naira() (util.go:70-74): rounding, sign, thousands separators.
// Formats: 1234.567 -> "₦1,234.57"; -0.5 -> "-₦0.50"; 1.15 -> "₦1.15".

export function naira(v: number): string {
  if (!Number.isFinite(v)) return '₦0.00';
  const neg = v < 0;
  const abs = Math.abs(v);
  // Round to 2 decimals first so 1.005-style half cases use the rounded value.
  const rounded = Math.round(abs * 100) / 100;
  const whole = Math.floor(rounded);
  const frac = Math.round((rounded - whole) * 100);
  const w = whole.toLocaleString('en-US');
  const f = frac < 10 ? '0' + frac : String(frac);
  return (neg ? '-₦' : '₦') + w + '.' + f;
}

/** f2 (util.go): up to 2 decimals, no trailing-zero stripping beyond 2. */
export function f2(v: number): string {
  return v.toFixed(2);
}

/** The cash-status sub-line (cashout.go subFor, AU-5). */
export function subFor(cfg: { at: number; mode: '%' | 'ratio' | 'abs'; targetProfit: number }): string {
  if (cfg.at > 0) {
    if (cfg.mode === '%') return `profit @${f2(cfg.at)}%`;
    if (cfg.mode === 'ratio') return `profit @${f2(cfg.at)}x`;
    return `profit @${naira(cfg.at)}`;
  }
  if (cfg.targetProfit > 0) return `profit @${naira(cfg.targetProfit)}`;
  return '';
}

/** AU-2: configured interval; <=0 -> 5; floor 2. */
export function effectiveInterval(intervalSecs: number): number {
  let interval = intervalSecs;
  if (interval <= 0) interval = 5;
  if (interval < 2) interval = 2;
  return interval;
}
