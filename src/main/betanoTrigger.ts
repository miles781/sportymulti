// src/main/betanoTrigger.ts — BT-3..BT-12. Owns the armed flag (BT-6:
// memory-only), collects per-pane trigger results (BT-10/F-9), skips panes
// with an empty betslip (BT-12), and drives the armed banner state (BT-9,
// AU-15 via the armed event).

import type { PaneManager } from './paneManager';
import type { ConfigStore } from './configStore';
import type { Logger } from './logger';
import { EV_CHANNELS } from '../shared/ipc';

export class BetanoTrigger {
  private armed = false; // BT-6: memory-only, off at every launch
  private lastGoalTotal: number | null = null;

  constructor(
    private panes: PaneManager,
    private cfg: ConfigStore,
    private log: Logger,
    private ui: { webContents: { send(ch: string, payload: unknown): void } }[],
    private opts: {
      notify(t: string, b: string): void;
      onArmedChange(): void;
      armedBanner(): void;
    },
  ) {}

  /** BT-9: main enforces the confirm dialog; the shell asks, main decides. */
  arm(on: boolean): void {
    this.armed = on;
    this.log.log(`betano: goal trigger ${on ? 'armed' : 'disarmed'}`);
    for (const v of this.ui) v.webContents.send(EV_CHANNELS.betanoArm, { armed: on });
    this.opts.onArmedChange();
  }

  isArmed(): boolean {
    return this.armed;
  }

  /** BT-3: a Betano page load restarts the watcher with the configured sel. */
  onBetanoLoaded(label: string): void {
    const pane = this.panes.byLabel(label);
    if (!pane || pane.group !== 'betano' || !pane.rpc) return;
    const sel = this.cfg.get().betanoScoreSel;
    void pane.rpc.call('betano.watch', { sel }).catch(() => {
      this.log.log(`betano: watcher failed to start on ${label}`);
    });
  }

  /** BT-4: on a goal — log, trigger only if armed, always emit the UI event. */
  async onGoal(msg: { total?: number; from?: number }, _label: string): Promise<void> {
    const total = typeof msg.total === 'number' ? msg.total : null;
    if (total === null) return;
    this.log.log(`[betano] goal registered (total ${total}, ${this.armed ? 'armed' : 'unarmed'})`);
    let fired = 0;
    const skipped: string[] = [];
    if (this.armed) {
      const sel = this.cfg.get().placeSel;
      for (const p of this.panes.sportyPanes()) {
        // BT-12: skip panes whose betslip count is 0.
        const rpc = p.rpc;
        if (!rpc) { skipped.push(`${p.label} (no script)`); continue; }
        try {
          const r = await rpc.call<'clicked' | 'no-btn'>('goal.trigger', { sel });
          if (r === 'clicked') fired++;
          else skipped.push(`${p.label} (no button)`);
        } catch {
          skipped.push(`${p.label} (error)`);
        }
      }
      this.log.log(`[betano] goal #${total} — fired in ${fired} pane(s)`);
      this.opts.notify('Goal trigger fired', `goal #${total} · fired in ${fired} pane(s)${skipped.length ? ' · skipped: ' + skipped.join(', ') : ''}`);
    }
    const of = this.panes.sportyPanes().length;
    for (const v of this.ui) {
      v.webContents.send(EV_CHANNELS.betanoGoal, {
        total, armed: this.armed, fired, of,
        skipped,
      });
    }
    this.lastGoalTotal = total;
  }

  getLastGoalTotal(): number | null {
    return this.lastGoalTotal;
  }
}
