// test/unit/pure-money.test.ts — CO-14/UI-12: one money formatter with
// rounding, sign, separators; subFor and effectiveInterval (AU-2).
import { describe, expect, it } from 'vitest';
import { naira, f2, subFor, effectiveInterval } from '../../src/shared/pure/money';

describe('CO-14 naira() (fixes B11: minus + truncation)', () => {
  it.each([
    [1234.567, '₦1,234.57'],
    [1.15, '₦1.15'],
    [-0.5, '-₦0.50'],
    [-1.5, '-₦1.50'],
    [0, '₦0.00'],
    [100, '₦100.00'],
    [1234567.891, '₦1,234,567.89'],
    [2.675, '₦2.68'], // rounding, not truncation
  ])('naira(%d) === %s', (v, want) => expect(naira(v)).toBe(want));
  it('NaN/Inf -> ₦0.00, never "NaN"', () => {
    expect(naira(Number.NaN)).toBe('₦0.00');
    expect(naira(Number.POSITIVE_INFINITY)).toBe('₦0.00');
  });
});

describe('f2', () => {
  it('formats to 2 decimals', () => {
    expect(f2(20)).toBe('20.00');
    expect(f2(1.5)).toBe('1.50');
  });
});

describe('AU-5 subFor', () => {
  it('% mode', () => expect(subFor({ at: 20, mode: '%', targetProfit: 0 })).toBe('profit @20.00%'));
  it('ratio mode', () => expect(subFor({ at: 1.5, mode: 'ratio', targetProfit: 0 })).toBe('profit @1.50x'));
  it('abs mode', () => expect(subFor({ at: 120, mode: 'abs', targetProfit: 0 })).toBe('profit @₦120.00'));
  it('targetProfit only', () => expect(subFor({ at: 0, mode: '%', targetProfit: 130 })).toBe('profit @₦130.00'));
  it('nothing set', () => expect(subFor({ at: 0, mode: '%', targetProfit: 0 })).toBe(''));
});

describe('AU-2 effectiveInterval', () => {
  it.each([
    [0, 5],
    [-3, 5],
    [1, 2],
    [30, 30],
  ])('intervalSecs %d -> %d', (v, want) => expect(effectiveInterval(v)).toBe(want));
});
