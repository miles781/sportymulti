// src/shared/pure/layout.ts — port of internal/smb/layout.go (TRD PM-4).
// One row, n full-height columns, 8 px gap, widths floored.
// Pure: unit-tested in test/unit/pure-layout.test.ts.

export const PANE_GAP = 8.0; // internal/smb/layout.go PaneGap

export interface Cell { x: number; y: number; w: number; h: number }

export function cells(n: number, W: number, H: number): { cols: number; rows: number; out: Cell[] } {
  if (n <= 0) return { cols: 0, rows: 0, out: [] };
  const cols = n;
  const rows = 1;
  const gapW = PANE_GAP * (cols - 1);
  const cw = Math.floor((W - gapW) / cols);
  const ch = Math.floor(H);
  const out: Cell[] = [];
  for (let i = 0; i < n; i++) {
    out.push({ x: i * (cw + PANE_GAP), y: 0, w: cw, h: ch });
  }
  return { cols, rows, out };
}

// internal/smb/layout.go NumLoose — kept for parity, though the one-row
// layout never has a loose row.
export function numLoose(n: number, cols: number): number {
  if (cols <= 0) return n;
  const loose = n % cols;
  return loose !== 0 ? loose : Math.min(n, cols);
}
