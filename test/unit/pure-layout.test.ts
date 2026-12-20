// test/unit/pure-layout.test.ts — PM-4 grid math (legacy smb_test.go Cells
// and the TRD PM-4 AC: W=1360, n=5 -> width 265, x = 0, 273, 546, 819, 1092).
import { describe, expect, it } from 'vitest';
import { cells, numLoose, PANE_GAP } from '../../src/shared/pure/layout';

describe('PM-4 Cells: one row, n full-height columns, 8px gap, floored widths', () => {
  it('n=1: full area', () => {
    const { cols, rows, out } = cells(1, 1280, 720);
    expect(cols).toBe(1);
    expect(rows).toBe(1);
    expect(out).toEqual([{ x: 0, y: 0, w: 1280, h: 720 }]);
  });

  it.each([2, 3, 5, 6])('n=%d: vertical columns', (n) => {
    const { cols, rows, out } = cells(n, 1280, 720);
    expect(cols).toBe(n);
    expect(rows).toBe(1);
    expect(out).toHaveLength(n);
    for (const c of out) {
      expect(c.y).toBe(0);
      expect(c.h).toBe(720);
      expect(c.w).toBeGreaterThan(0);
      expect(c.w).toBeLessThan(c.h); // vertical
    }
    const last = out[out.length - 1]!;
    expect(last.x + last.w).toBeLessThanOrEqual(1280 + 0.5);
  });

  it('TRD PM-4 AC: W=1360, n=5 -> width 265, x = 0, 273, 546, 819, 1092', () => {
    const { out } = cells(5, 1360, 860);
    expect(out.map((c) => c.w)).toEqual([265, 265, 265, 265, 265]);
    expect(out.map((c) => c.x)).toEqual([0, 273, 546, 819, 1092]);
  });

  it('TRD PM-4 AC: n=1 -> width 1360', () => {
    const { out } = cells(1, 1360, 860);
    expect(out[0]!.w).toBe(1360);
  });

  it('n<=0: empty', () => {
    expect(cells(0, 100, 100).out).toEqual([]);
  });

  it('gap is 8 px (PM-4)', () => {
    expect(PANE_GAP).toBe(8);
  });

  it('numLoose parity with legacy (one row: never incomplete)', () => {
    expect(numLoose(5, 5)).toBe(5);
    expect(numLoose(3, 0)).toBe(3);
  });
});
