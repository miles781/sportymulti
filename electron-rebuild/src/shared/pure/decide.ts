// src/shared/pure/decide.ts — the auto-cash-out decision as a PURE function
// (TP-1, AU-3, AU-8). Ports cashout.go:343-405 with the [Fix] behaviors.

export interface BetLike {
  id: string;
  stake: number;
  cashOutAmount: number;
  isCashable: boolean;
}

export interface AutoCashCfg {
  enabled: boolean;
  targetProfit: number;
  intervalSecs: number;
  mode: '%' | 'ratio' | 'abs';
  at: number;
}

export type Decision =
  | { action: 'cash-out'; betId: string; reason: string; metric: number }
  | { action: 'wait'; reason: string; metric?: number }
  | { action: 'refuse'; reason: string };

/**
 * The trigger metric (cashout.go autoMetric): '%' = profit % of stake,
 * 'ratio' = cashOut/stake, 'abs' = raw cash-out amount (F-2: the amount,
 * NOT amount-minus-stake; the UI labels it "₦ cash-out", AU-14).
 * Stake <= 0 gives 0 for '%' and 'ratio' (cashout.go:388-390).
 */
export function autoMetric(b: BetLike, mode: AutoCashCfg['mode']): number {
  switch (mode) {
    case '%':
      if (b.stake <= 0) return 0;
      return ((b.cashOutAmount - b.stake) / b.stake) * 100;
    case 'ratio':
      if (b.stake <= 0) return 0;
      return b.cashOutAmount / b.stake;
    default:
      return b.cashOutAmount;
  }
}

/**
 * decide(bets, cfg) — AU-3. Both conditions apply when both are set:
 *  - the best cashable bet by cash-out amount,
 *  - a targetProfit floor on that amount,
 *  - an `at` threshold on the mode metric.
 * AU-8: enabled with no threshold at all is refused ("Set a threshold").
 */
export function decide(bets: BetLike[], cfg: AutoCashCfg): Decision {
  if (cfg.enabled && cfg.targetProfit <= 0 && cfg.at <= 0) {
    return { action: 'refuse', reason: 'Set a threshold' };
  }
  let best: BetLike | null = null;
  for (const b of bets) {
    if (!b.isCashable) continue;
    if (!best || b.cashOutAmount > best.cashOutAmount) best = b;
  }
  if (!best) return { action: 'wait', reason: 'no cashable bets' };
  if (cfg.targetProfit > 0 && best.cashOutAmount < cfg.targetProfit) {
    return { action: 'wait', reason: 'amount below target', metric: best.cashOutAmount };
  }
  if (cfg.at > 0) {
    const m = autoMetric(best, cfg.mode);
    if (m < cfg.at) return { action: 'wait', reason: 'metric below threshold', metric: m };
  }
  return {
    action: 'cash-out',
    betId: best.id,
    reason: 'threshold met',
    metric: autoMetric(best, cfg.mode),
  };
}
