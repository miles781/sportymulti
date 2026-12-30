// test/unit/pure-mirror.test.ts — MR-3/MR-2/MR-4: port of internal/smb/
// mirror_test.go (TRD says: table test of MirrorGate matches mirror_test.go).
import { describe, expect, it } from 'vitest';
import { mirrorGate, mirrorTarget, CH_MIRROR_CLICK, CH_SCROLL, CH_MIRROR_STAKE }
  from '../../src/shared/pure/mirror';

const ALL = { mirrorClicks: true, mirrorStake: true, syncScroll: true };
const NONE = { mirrorClicks: false, mirrorStake: false, syncScroll: false };

describe('MR-3 mirrorGate (mirror_test.go TestMirrorGate)', () => {
  it('all on: every replay channel passes', () => {
    for (const ch of [CH_MIRROR_CLICK, CH_SCROLL, CH_MIRROR_STAKE]) {
      expect(mirrorGate(ALL, ch)).toBe(true);
    }
  });
  it('all off: nothing passes', () => {
    for (const ch of [CH_MIRROR_CLICK, CH_SCROLL, CH_MIRROR_STAKE]) {
      expect(mirrorGate(NONE, ch)).toBe(false);
    }
  });
  it('each toggle gates only its own channel', () => {
    const clicksOnly = { mirrorClicks: true, mirrorStake: false, syncScroll: false };
    expect(mirrorGate(clicksOnly, CH_MIRROR_CLICK)).toBe(true);
    expect(mirrorGate(clicksOnly, CH_MIRROR_STAKE)).toBe(false);
    expect(mirrorGate(clicksOnly, CH_SCROLL)).toBe(false);
    const stakeOnly = { mirrorClicks: false, mirrorStake: true, syncScroll: false };
    expect(mirrorGate(stakeOnly, CH_MIRROR_STAKE)).toBe(true);
    expect(mirrorGate(stakeOnly, CH_MIRROR_CLICK)).toBe(false);
    const scrollOnly = { mirrorClicks: false, mirrorStake: false, syncScroll: true };
    expect(mirrorGate(scrollOnly, CH_SCROLL)).toBe(true);
    expect(mirrorGate(scrollOnly, CH_MIRROR_CLICK)).toBe(false);
  });
  it('unknown channels never mirror', () => {
    expect(mirrorGate(ALL, 'pane-click')).toBe(false);
    expect(mirrorGate(ALL, 'sm-prefs')).toBe(false);
    expect(mirrorGate(ALL, '')).toBe(false);
  });
});

describe('MR-2/MR-4 mirrorTarget (mirror_test.go TestMirrorTarget)', () => {
  it('same group, different pane: mirrored', () => {
    expect(mirrorTarget('P1', 'P2', 'sportybet', 'sportybet')).toBe(true);
    expect(mirrorTarget('P3', 'P1', 'sportybet', 'sportybet')).toBe(true);
  });
  it('never the source pane (MR-4)', () => {
    expect(mirrorTarget('P1', 'P1', 'sportybet', 'sportybet')).toBe(false);
  });
  it('Betano never mirrors to/from SportyBet', () => {
    expect(mirrorTarget('P1', 'B', 'sportybet', 'betano')).toBe(false);
    expect(mirrorTarget('B', 'P1', 'betano', 'sportybet')).toBe(false);
  });
  it('empty group defaults to sportybet', () => {
    expect(mirrorTarget('P1', 'P2', '', '')).toBe(true);
  });
});
