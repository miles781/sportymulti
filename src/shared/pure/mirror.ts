// src/shared/pure/mirror.ts — port of internal/smb/mirror.go (MR-2, MR-3,
// MR-4). Pure gating and target rules for mirroring.

export const CH_MIRROR_CLICK = 'mirror-click';
export const CH_SCROLL = 'sm-scroll';
export const CH_MIRROR_STAKE = 'mirror-stake';

export interface MirrorSettings {
  mirrorClicks: boolean;
  mirrorStake: boolean;
  syncScroll: boolean;
}

/** MR-3: each channel gated by its own setting; unknown channels never mirror. */
export function mirrorGate(s: MirrorSettings, ch: string): boolean {
  switch (ch) {
    case CH_MIRROR_CLICK: return s.mirrorClicks;
    case CH_SCROLL: return s.syncScroll;
    case CH_MIRROR_STAKE: return s.mirrorStake;
    default: return false;
  }
}

/**
 * MR-2/MR-4: `to` receives a replay from `from` only when it is a different
 * pane in the same group. Empty group defaults to 'sportybet' (legacy panes).
 */
export function mirrorTarget(from: string, to: string, groupOfFrom: string, groupOfTo: string): boolean {
  if (from === to) return false; // MR-4: never the source itself
  const g1 = groupOfFrom === '' ? 'sportybet' : groupOfFrom;
  const g2 = groupOfTo === '' ? 'sportybet' : groupOfTo;
  return g1 === g2;
}
