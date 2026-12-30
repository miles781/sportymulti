// src/main/mirrorRouter.ts — routes pane capture messages into replays
// (MR-2, MR-3, MR-4, MR-10). Owns the latency sample window (LT-4) and the
// mirror-flash event. Pure enough to unit-test with a fake PaneManager.

import { mirrorGate, mirrorTarget, CH_MIRROR_CLICK, CH_SCROLL, CH_MIRROR_STAKE }
  from '../shared/pure/mirror';
import { TO_PANE_CHANNELS, EV_CHANNELS } from '../shared/ipc';

export const REPLAY_CHANNEL: Record<string, string> = {
  'pane-click': CH_MIRROR_CLICK,
  'pane-scroll': CH_SCROLL,
  'pane-stake': CH_MIRROR_STAKE,
};

export const TO_PANE_EVENT: Record<string, string> = {
  [CH_MIRROR_CLICK]: TO_PANE_CHANNELS.mirrorClick,
  [CH_SCROLL]: TO_PANE_CHANNELS.mirrorScroll,
  [CH_MIRROR_STAKE]: TO_PANE_CHANNELS.mirrorStake,
};

/** 8.1 pane state auth: login-wall detection is done via cash.loginWall. */

export interface PaneRef {
  label: string;
  group: 'sportybet' | 'betano';
  send(channel: string, payload: unknown): void;
}

export interface MirrorHost {
  settings(): { mirrorClicks: boolean; mirrorStake: boolean; syncScroll: boolean };
  panes(): PaneRef[];
  log(msg: string): void;
  uiFlash(from: string, to: string): void;
  latencySample(execMs: number): void;
}

export class MirrorRouter {
  constructor(private host: MirrorHost) {}

  /**
   * A capture message arrived from pane `from`. `payload` is the single
   * message object (the preload re-wraps it into args on delivery). Never
   * throws.
   */
  onCapture(from: string, ch: string, payload: unknown): void {
    try {
      const replayCh: string | undefined = REPLAY_CHANNEL[ch];
      if (!replayCh) return; // MR-3: unknown channels never mirror
      if (!mirrorGate(this.host.settings(), replayCh)) return; // MR-3 gating
      const src = this.host.panes().find((p) => p.label === from);
      if (!src) return;
      // MR-2: Betano is never a source.
      if (src.group === 'betano') return;
      for (const to of this.host.panes()) {
        if (!mirrorTarget(from, to.label, src.group, to.group)) continue; // MR-4
        try {
          to.send(TO_PANE_EVENT[replayCh] ?? '', payload);
          this.host.uiFlash(from, to.label); // MR-10: flash per target
        } catch {
          /* a dead target must not break the fanout (NF-4) */
        }
      }
      if (ch === 'pane-click') {
        this.host.log(`[mirror] click on ${from}`);
      }
    } catch {
      /* mirroring must never take the app down (NF-4) */
    }
  }
}

/** LT-4 [Fix]: true rolling median of the last 50 exec samples. */
export class LatencyWindow {
  private samples: number[] = [];

  push(execMs: number): void {
    if (!Number.isFinite(execMs) || execMs < 0) return;
    this.samples.push(execMs);
    if (this.samples.length > 50) this.samples.shift();
  }

  get p50(): number | null {
    if (!this.samples.length) return null;
    const sorted = [...this.samples].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const a = sorted[mid];
    const b = sorted[mid - 1];
    if (typeof a !== 'number') return null;
    // median: even counts average the middle pair (both are "p50" readings)
    return sorted.length % 2 === 1 ? a : (typeof b === 'number' ? (b + a) / 2 : a);
  }

  get last(): number | null {
    const v = this.samples[this.samples.length - 1];
    return typeof v === 'number' ? v : null;
  }
}

/** Adapts a PaneManager + shell views into the MirrorHost shape. */
export function uiFlashTo(views: { webContents: { send: (ch: string, p: unknown) => void } }[]): (from: string, to: string) => void {
  return (from, to) => {
    for (const v of views) v.webContents.send(EV_CHANNELS.mirrorFlash, { from, to });
  };
}
