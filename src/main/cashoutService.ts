// src/main/cashoutService.ts — CO-4..CO-16, AU-9, AU-16, TG-7, F-1.
// The single-pane cash-out step sequence and the single-flight Cash Out All,
// exactly per TRD 3.6 + the [Fix] requirements:
//   CO-9  enabled-only counts come from the cash driver (shim-cash).
//   CO-10 page check before acting: URL must contain my_accounts/open_bets.
//   CO-11 confirmation + disabled button live in the shell UI; main enforces
//         single-flight.
//   CO-12 failures are emitted as cash-status events (error:true).
//   CO-15 SM_DRY_RUN stops before the final confirm and logs bet + amount.

import type { PaneManager, Pane } from './paneManager';
import type { Logger } from './logger';
import type { ConfigStore } from './configStore';
import { EV_CHANNELS } from '../shared/ipc';
import { naira } from '../shared/pure/money';
import { OpenBetsClient } from './openBetsClient';
import { safeUrl } from '../shared/pure/redact';

const POLL_MS = 250;
const CONFIRM_WAIT_MS = 5000; // CO-4: 5 s for the confirm button
const OUTCOME_WAIT_MS = 6000; // CO-4: 6 s for the outcome

export interface CashStatus {
  pane: string;
  line: string;
  sub?: string;
  count?: number;
  ts?: number;
  error?: string;
}

export class CashoutService {
  private running = false; // CO-6: single-flight

  constructor(
    private panes: PaneManager,
    private log: Logger,
    private cfg: ConfigStore,
    private opts: { dryRun: boolean; mockBase?: string; notify(title: string, body: string): void },
    private emit: (status: CashStatus) => void,
  ) {}

  /** CO-10/F-1: the page check. */
  private static pageOk(p: Pane): boolean {
    return p.url.includes('my_accounts/open_bets');
  }

  private static paneErr(label: string): string {
    return `Pane #${label.replace(/^P/, '')} is not on the Open bets page`;
  }

  /** CO-4: one bet's full step sequence. Error strings kept verbatim. */
  async cashOutOne(p: Pane, id: string): Promise<string> {
    const rpc = p.rpc;
    if (!rpc) throw new Error('panel script not active');
    if (!CashoutService.pageOk(p)) throw new Error(CashoutService.paneErr(p.label)); // CO-10

    // LF-4/CO-4 host rule; TP-4 mock base is accepted in test mode.
    const onSporty = p.url.includes('sportybet.com')
      || (this.opts.mockBase ? p.url.startsWith(this.opts.mockBase) : false);
    if (!onSporty) throw new Error('panel is not on sportybet.com');

    // 1. login wall check (CO-8)
    if (await rpc.call<boolean>('cash.loginWall')) throw new Error('Please sign in.');

    // 2. dismiss the live-stream intro
    await rpc.call<boolean>('cash.dismissIntro');

    // 3. pick (CO-5: id match through the Vue chain; '' = first enabled)
    const pick = await rpc.call<{ found: boolean; enabled?: boolean; amount?: number | null; total: number }>(
      'cash.pick', id ? { id } : {});
    if (!pick || !pick.found) {
      if (pick && pick.total === 0) throw new Error('no open bets');
      throw new Error('no cashable bets');
    }
    if (pick.enabled === false) throw new Error('button disabled');
    const amount = typeof pick.amount === 'number' ? pick.amount : null;

    // 4. press (Vue-aware)
    const how = await rpc.call<'vue' | 'click' | null>('cash.press');
    if (!how) throw new Error('no cashable bets');

    // CO-15: dry run stops here — nothing is confirmed.
    if (this.opts.dryRun) {
      this.log.log(`[dry-run] would confirm cash-out on ${p.label} bet ${id || '(first)'} amount ${amount ?? '?'}`);
      return 'dry-run';
    }

    // 5. wait up to 5 s for the confirm button
    const t0 = Date.now();
    let present = false;
    while (Date.now() - t0 < CONFIRM_WAIT_MS) {
      present = await rpc.call<boolean>('cash.confirmPresent');
      if (present) break;
      await sleep(POLL_MS);
    }
    if (!present) throw new Error('confirm button did not appear');

    // 6. confirm + wait up to 6 s for an outcome
    await rpc.call<'vue' | 'click' | null>('cash.confirm');
    const t1 = Date.now();
    let outcome = '';
    while (Date.now() - t1 < OUTCOME_WAIT_MS) {
      outcome = await rpc.call<'success' | 'error' | ''>('cash.outcome');
      if (outcome) break;
      await sleep(POLL_MS);
    }

    // 7. dismiss + classify
    await rpc.call<boolean>('cash.dismiss');
    if (outcome === 'success') {
      this.opts.notify('Cash-out done', `${p.label}: cashed out ${amount !== null ? naira(amount) : 'a bet'}`);
      return 'success';
    }
    throw new Error(`cashout ${outcome || 'unknown'}`);
  }

  /**
   * CO-6/CO-7: Cash Out All. Single-flight; a known label runs that pane
   * only; unknown label errors. Per pane: up to 12 bets, stop at first
   * error. Returns {msg, err} in the legacy shape.
   */
  async cashOutAll(label: string | undefined): Promise<{ msg: string; err: string }> {
    if (this.running) return { msg: 'cash out already running', err: '' };
    this.running = true;
    try {
      if (label) {
        const p = this.panes.byLabel(label);
        if (!p) return { msg: `no pane ${label}`, err: 'no pane' };
        return await this.runOn([p]);
      }
      // All SportyBet panes currently on sportybet.com (legacy semantics).
      const targets = this.panes.sportyPanes().filter((p) => p.url.includes('sportybet.com'));
      return await this.runOn(targets);
    } finally {
      this.running = false;
    }
  }

  private async runOn(targets: Pane[]): Promise<{ msg: string; err: string }> {
    let ok = 0;
    const errs: string[] = [];
    for (const p of targets) {
      // CO-10: page check FIRST, per pane, visibly.
      if (!CashoutService.pageOk(p)) {
        errs.push(CashoutService.paneErr(p.label));
        this.emit({ pane: p.label, line: CashoutService.paneErr(p.label), error: CashoutService.paneErr(p.label) });
        continue;
      }
      try {
        // up to 12 bets per pane (CO-6)
        for (let i = 0; i < 12; i++) {
          const rpc = p.rpc;
          if (!rpc) { errs.push('panel script not active'); break; }
          const count = await rpc.call<number>('cash.count');
          if (!count || count <= 0) break;
          await this.cashOutOne(p, '');
          ok++;
        }
      } catch (e) {
        // CO-6: stop that pane at its first failure.
        const msg = String(e instanceof Error ? e.message : e);
        errs.push(`${p.label}: ${msg}`);
        this.log.log(`[cashout] panel ${p.label}: ${msg}`);
        // CO-12: failures reach the UI.
        this.emit({ pane: p.label, line: msg, error: msg });
        continue;
      }
    }
    if (errs.length === 0 && ok === 0) {
      const msg = 'no cashable bets';
      this.emit({ pane: '', line: msg });
      return { msg, err: '' };
    }
    if (errs.length === 0) {
      const msg = `cashed out ${ok}`;
      this.emit({ pane: '', line: msg, ts: Date.now() });
      this.opts.notify('Cash Out All done', msg);
      return { msg, err: '' };
    }
    if (ok === 0) {
      return { msg: errs.join('; '), err: 'failed' };
    }
    const msg = `cashed out ${ok} ok, ${errs.length} failed`;
    this.emit({ pane: '', line: msg, error: errs.join('; ') });
    return { msg: `cashed out ${ok}/${ok + errs.length}`, err: `${errs.length} not cashed out` };
  }

  /** CO-1..CO-3 / TG-7: the bets list for a pane's OWN session. */
  async betsList(label: string | undefined): Promise<{ bets: unknown[]; disabled?: boolean; err?: string }> {
    if (!this.cfg.get().cashAbleBets) {
      return { bets: [], disabled: true }; // CO-3: list disabled only
    }
    // TG-7: the drawer list uses the TARGET pane's session when no label is
    // given (legacy behavior: bets came from the target's cookies).
    const target = label
      ? this.panes.byLabel(label)
      : this.panes.byLabel(this.panes.getTarget());
    if (!target) return { bets: [], err: 'set a target pane (◎) that is signed in' };
    try {
      const bets = await openBetsFor(target, this.opts.mockBase).fetchOpenBets();
      return { bets };
    } catch (e) {
      const msg = String(e instanceof Error ? e.message : e);
      this.emit({ pane: target.label, line: msg, error: msg }); // CO-12
      return { bets: [], err: msg };
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** AU-9: per-pane client factory — the ONLY way a pane session is read
 * (SS-4), through session.fetch of that pane's partition. */
export function openBetsFor(pane: Pane, mockBase?: string): OpenBetsClient {
  return new OpenBetsClient(pane.view.webContents.session, mockBase);
}

void safeUrl; void EV_CHANNELS;
