// src/main/autoCashoutWorker.ts — AU-1..AU-16. One worker per pane label,
// setTimeout loop (EL-33), re-read config after every sleep (AU-7/B1),
// failures surfaced + pause after 5 (AU-10/U1), starts OFF after restart
// (AU-11 — enforced by ConfigStore forcing enabled:false on load).

import type { PaneManager } from './paneManager';
import type { ConfigStore, AutoCashEntry } from './configStore';
import type { Logger } from './logger';
import { decide, type BetLike, type AutoCashCfg } from '../shared/pure/decide';
import { effectiveInterval, subFor } from '../shared/pure/money';
import { openBetsFor } from './cashoutService';
import type { CashStatus } from './cashoutService';
import type { OpenBetsClient } from './openBetsClient';

export class AutoCashoutWorker {
  private timer: NodeJS.Timeout | null = null;
  private failures = 0;
  private paused = false;

  constructor(
    public readonly label: string,
    private panes: PaneManager,
    private cfg: ConfigStore,
    private log: Logger,
    private opts: { mockBase?: string; dryRun: boolean; notify(t: string, b: string): void },
    private emit: (status: CashStatus & { error?: string }) => void,
    private cashOutOne: (pane: string, betId: string) => Promise<string>,
    private onArmedChange: () => void,
  ) {}

  /** AU-1: enabling twice never starts a second loop. */
  start(): void {
    if (this.timer) return;
    this.paused = false;
    this.failures = 0;
    this.loop();
    this.onArmedChange();
  }

  stop(): void {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this.onArmedChange();
  }

  get isRunning(): boolean {
    return this.timer !== null;
  }

  private async loop(): Promise<void> {
    // AU-2: interval from the CURRENT config each cycle.
    this.timer = setTimeout(() => { void this.tick(); }, effectiveInterval(this.entry().intervalSecs) * 1000);
  }

  private entry(): AutoCashEntry {
    return this.cfg.get().autoCashout[this.label]
      ?? { enabled: false, targetProfit: 0, intervalSecs: 5, mode: '%', at: 0 };
  }

  /** One worker tick. AU-7 [Fix]: re-read config AFTER the sleep. */
  private async tick(): Promise<void> {
    this.timer = null;
    const entry = this.entry();
    if (!entry.enabled) { this.stop(); return; } // AU-7: disabled mid-sleep
    const pane = this.panes.byLabel(this.label);
    if (!pane || pane.group !== 'sportybet' || !pane.url.includes('sportybet.com')) {
      this.emit({ pane: this.label, line: 'waiting for pane' });
      this.timer = setTimeout(() => { void this.tick(); }, effectiveInterval(this.entry().intervalSecs) * 1000);
      return;
    }
    try {
      const client: OpenBetsClient = openBetsFor(pane, this.opts.mockBase);
      const bets = await client.fetchOpenBets();
      this.failures = 0;
      const cashable = bets.filter((b) => b.isCashable).length;
      const best = bets.filter((b) => b.isCashable)
        .reduce<BetLike | null>((acc, b) => (!acc || b.cashOutAmount > acc.cashOutAmount ? b : acc), null);
      // AU-5: status line + sub-line formats (UI-12: no stray " . ").
      this.emit({
        pane: this.label,
        line: `watching ${cashable} bet(s) · best ${best ? nairaOf(best.cashOutAmount) : '—'}`,
        sub: subFor({ at: entry.at, mode: entry.mode, targetProfit: entry.targetProfit }),
        count: cashable,
        ts: Date.now(),
      });
      const d = decide(bets as BetLike[], entry as AutoCashCfg);
      if (d.action === 'cash-out') {
        // AU-4: cash out the bet that met the trigger, by id.
        const result = await this.cashOutOne(this.label, d.betId);
        this.log.log(`auto cashed out ${this.label}: ${result}`);
        this.opts.notify('Auto cash-out', `${this.label}: ${result}`);
      }
    } catch (e) {
      // AU-10 [Fix]: errors reach the UI in red; 5 consecutive -> pause.
      const msg = String(e instanceof Error ? e.message : e);
      this.failures++;
      this.emit({ pane: this.label, line: msg, error: msg });
      this.log.log(`[auto ${this.label}] ${msg}`);
      if (this.failures >= 5) {
        this.paused = true;
        this.stop();
        const pauseMsg = `auto cash-out ${this.label} paused after ${this.failures} failures`;
        this.emit({ pane: this.label, line: pauseMsg, error: pauseMsg });
        this.opts.notify('Auto cash-out paused', pauseMsg);
        this.log.log(pauseMsg);
        return;
      }
    }
    if (entry.enabled) this.loop();
  }
}

function nairaOf(v: number): string {
  return '₦' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
