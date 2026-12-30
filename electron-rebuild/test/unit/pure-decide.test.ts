// test/unit/pure-decide.test.ts — TP-1: the decision table 12.3, verbatim.
// The cash-out decision is a pure function decide(bets, cfg) (AU-3, AU-8).
import { describe, expect, it } from 'vitest';
import { decide, autoMetric, type BetLike, type AutoCashCfg } from '../../src/shared/pure/decide';

const bet = (stake: number, cashOut: number, id = 'B1'): BetLike =>
  ({ id, stake, cashOutAmount: cashOut, isCashable: true });

const cfg = (over: Partial<AutoCashCfg>): AutoCashCfg => ({
  enabled: true, targetProfit: 0, intervalSecs: 5, mode: '%', at: 0, ...over,
});

describe('TP-1 decision table (TRD 12.3, row by row)', () => {
  it('stake 100, cashOut 120, %, at 20 -> cash out (metric 20 >= 20)', () => {
    const d = decide([bet(100, 120)], cfg({ mode: '%', at: 20 }));
    expect(d.action).toBe('cash-out');
    if (d.action === 'cash-out') expect(d.betId).toBe('B1');
  });
  it('stake 100, cashOut 119, %, at 20 -> wait', () => {
    const d = decide([bet(100, 119)], cfg({ mode: '%', at: 20 }));
    expect(d.action).toBe('wait');
  });
  it('stake 100, cashOut 120, ratio, at 1.2 -> cash out', () => {
    const d = decide([bet(100, 120)], cfg({ mode: 'ratio', at: 1.2 }));
    expect(d.action).toBe('cash-out');
  });
  it('stake 100, cashOut 120, ratio, at 1.5 -> wait', () => {
    const d = decide([bet(100, 120)], cfg({ mode: 'ratio', at: 1.5 }));
    expect(d.action).toBe('wait');
  });
  it('stake 100, cashOut 120, abs, at 120 -> cash out (amount, F-2)', () => {
    const d = decide([bet(100, 120)], cfg({ mode: 'abs', at: 120 }));
    expect(d.action).toBe('cash-out');
  });
  it('stake 100, cashOut 120, %, at 20, targetProfit 130 -> wait (floor unmet)', () => {
    const d = decide([bet(100, 120)], cfg({ mode: '%', at: 20, targetProfit: 130 }));
    expect(d.action).toBe('wait');
  });
  it('stake 100, cashOut 140, %, at 20, targetProfit 130 -> cash out', () => {
    const d = decide([bet(100, 140)], cfg({ mode: '%', at: 20, targetProfit: 130 }));
    expect(d.action).toBe('cash-out');
  });
  it('stake 0, cashOut 50, %, at 20 -> wait (stake<=0 gives metric 0)', () => {
    const d = decide([bet(0, 50)], cfg({ mode: '%', at: 20 }));
    expect(d.action).toBe('wait');
  });
  it('at 0 and targetProfit 0 -> refuse (AU-8)', () => {
    const d = decide([bet(100, 120)], cfg({ at: 0, targetProfit: 0 }));
    expect(d.action).toBe('refuse');
    expect(d.action === 'refuse' ? d.reason : '').toBe('Set a threshold');
  });
  it('two cashable bets 100->110, 100->150: cash out the SECOND (best amount, AU-4)', () => {
    const d = decide([bet(100, 110, 'B1'), bet(100, 150, 'B2')], cfg({ mode: '%', at: 20 }));
    expect(d.action).toBe('cash-out');
    if (d.action === 'cash-out') expect(d.betId).toBe('B2');
  });
  it('non-cashable bets are ignored', () => {
    const d = decide([{ ...bet(100, 150), isCashable: false }], cfg({ mode: '%', at: 20 }));
    expect(d.action).toBe('wait');
  });
});

describe('autoMetric (cashout.go:385-400)', () => {
  it('% = (cashOut - stake)/stake*100', () => {
    expect(autoMetric(bet(100, 120), '%')).toBeCloseTo(20);
  });
  it('ratio = cashOut/stake', () => {
    expect(autoMetric(bet(100, 120), 'ratio')).toBeCloseTo(1.2);
  });
  it('abs = raw cash-out amount (F-2: amount, not profit)', () => {
    expect(autoMetric(bet(100, 120), 'abs')).toBe(120);
  });
  it('stake <= 0 gives 0 for % and ratio', () => {
    expect(autoMetric(bet(0, 50), '%')).toBe(0);
    expect(autoMetric(bet(0, 50), 'ratio')).toBe(0);
    expect(autoMetric(bet(-5, 50), 'abs')).toBe(50);
  });
});
