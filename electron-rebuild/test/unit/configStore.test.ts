// test/unit/configStore.test.ts — CFG-1..CFG-8, ST-2, ST-5..ST-7, B7, B13.
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ConfigStore, defaultConfig, maxPanesCap } from '../../src/main/configStore';

let tmp: string;
const newStore = (): ConfigStore => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'smcfg-'));
  return new ConfigStore(tmp);
};
afterEach(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ok */ } });

describe('CFG-1 missing file -> defaults (ST-11 values)', () => {
  it('loads defaults', () => {
    const c = newStore();
    c.load();
    const d = c.get();
    expect(d.maxPanes).toBe(5);
    expect(d.mirrorClicks).toBe(true);
    expect(d.mirrorStake).toBe(true);
    expect(d.syncScroll).toBe(true);
    expect(d.cashAbleBets).toBe(true);
    expect(d.rebetStake).toBe(10);
    expect(d.paneCount).toBe(0);
  });
});

describe('CFG-2/CFG-3 corrupt file -> defaults, file kept as .corrupt-<t>', () => {
  it('renames and reports', async () => {
    const c = newStore();
    fs.writeFileSync(path.join(tmp, 'config.json'), '{ not json');
    c.load();
    expect(c.corruptNotice).toContain('corrupt');
    const files = fs.readdirSync(tmp);
    expect(files.some((f) => f.startsWith('config.json.corrupt-'))).toBe(true);
    // defaults loaded
    expect(c.get().maxPanes).toBe(5);
  });
});

describe('ST-5/S6 settings-set validation', () => {
  it('unknown key -> throws, creates nothing', () => {
    const c = newStore();
    c.load();
    expect(() => c.set('x', 1)).toThrow(/unknown setting/);
    expect(c.get().autoCashout).toEqual({});
  });
  it('wrong type rejected', () => {
    const c = newStore();
    c.load();
    expect(() => c.set('mirrorClicks', 'yes')).toThrow(/boolean/);
    expect(() => c.set('maxPanes', 99)).toThrow(/maxPanes/);
    expect(() => c.set('rebetStake', 0)).toThrow(/> 0/);
  });
  it('valid sets persist (CFG-7) and round-trip', async () => {
    const c = newStore();
    c.load();
    c.set('mirrorClicks', false);
    c.set('rebetStake', 25);
    await c.flush();
    const c2 = new ConfigStore(tmp);
    c2.load();
    expect(c2.get().mirrorClicks).toBe(false);
    expect(c2.get().rebetStake).toBe(25);
  });
});

describe('AU-8/AU-13/F-10 setAutoCash validation', () => {
  it('refuses enable with no threshold', () => {
    const c = newStore();
    c.load();
    expect(() => c.setAutoCash('P1', { enabled: true, targetProfit: 0, at: 0 }))
      .toThrow(/Set a threshold/);
  });
  it('rejects bad label / mode / interval', () => {
    const c = newStore();
    c.load();
    expect(() => c.setAutoCash('Pzzz', { enabled: false })).toThrow(/label/);
    expect(() => c.setAutoCash('P1', { enabled: false, mode: 'foo' as '%' })).toThrow(/mode/);
    expect(() => c.setAutoCash('P1', { enabled: false, intervalSecs: 1 })).toThrow(/interval/);
    expect(() => c.setAutoCash('P1', { enabled: false, intervalSecs: 4000 })).toThrow(/interval/);
  });
  it('AU-6: interval 0 keeps stored value (toolbar semantics)', () => {
    const c = newStore();
    c.load();
    c.setAutoCash('P1', { enabled: false, intervalSecs: 30, mode: '%', at: 20, targetProfit: 0 });
    c.setAutoCash('P1', { enabled: false, intervalSecs: 0 });
    expect(c.get().autoCashout.P1!.intervalSecs).toBe(30);
  });
  it('AU-11: enabled is forced false on load', async () => {
    const c = newStore();
    c.load();
    c.setAutoCash('P1', { enabled: true, targetProfit: 100, at: 0, mode: '%' });
    expect(c.get().autoCashout.P1!.enabled).toBe(true); // in-memory ok while running
    await c.flush(); // wait for the serialized save before reloading
    const c2 = new ConfigStore(tmp);
    c2.load();
    expect(c2.get().autoCashout.P1!.enabled).toBe(false); // forced off on load
  });
});

describe('ST-7/B13 null maps recreated', () => {
  it('accounts: null and autoCashout: null load fine and accept writes', async () => {
    const c = newStore();
    fs.writeFileSync(path.join(tmp, 'config.json'),
      '{"schemaVersion":1,"maxPanes":5,"accounts":null,"autoCashout":null}');
    c.load();
    expect(c.get().accounts).toEqual({});
    c.setAutoCash('P1', { enabled: false, mode: '%', at: 20, targetProfit: 0 });
    c.setAccounts({ P1: { phoneEnc: 'eA==', passEnc: 'eA==' } });
    await c.flush();
    expect(fs.readFileSync(path.join(tmp, 'config.json'), 'utf8')).toContain('phoneEnc');
  });
});

describe('CFG-6/B7 serialized atomic saves', () => {
  it('50 parallel sets leave a valid file with the last value', async () => {
    const c = newStore();
    c.load();
    const writes = [];
    for (let i = 0; i < 50; i++) {
      writes.push(c.flush().then(() => { c.set('rebetStake', i + 1); }));
    }
    await Promise.all(writes);
    await c.flush();
    const raw = fs.readFileSync(path.join(tmp, 'config.json'), 'utf8');
    expect(() => JSON.parse(raw)).not.toThrow();
    const c2 = new ConfigStore(tmp);
    c2.load();
    expect(c2.get().rebetStake).toBe(50);
    // CFG-6: .bak of the previous good file exists
    expect(fs.existsSync(path.join(tmp, 'config.json.bak'))).toBe(true);
    // no stray temp files left
    expect(fs.readdirSync(tmp).some((f) => f.endsWith('.tmp'))).toBe(false);
  });
});

describe('CFG-3 computed layout is never written', () => {
  it('persisted JSON has no layout key', async () => {
    const c = newStore();
    c.load();
    c.set('mirrorClicks', true);
    await c.flush();
    const raw = JSON.parse(fs.readFileSync(path.join(tmp, 'config.json'), 'utf8'));
    expect('layout' in raw).toBe(false);
  });
});

describe('maxPanesCap (cfg.go:333-339)', () => {
  it('defaults to 5', () => expect(maxPanesCap()).toBe(5));
  it('SM_PANES may raise it', () => {
    process.env.SM_PANES = '8';
    try {
      expect(maxPanesCap()).toBe(8);
      const c = newStore();
      c.load();
      c.set('maxPanes', 8);
      expect(c.get().maxPanes).toBe(8);
    } finally {
      delete process.env.SM_PANES;
    }
  });
});

describe('defaultConfig shape (5.2 example)', () => {
  it('matches the TRD example keys', () => {
    const d = defaultConfig();
    expect(d.schemaVersion).toBe(1);
    expect(d).toHaveProperty('stakeSel');
    expect(d).toHaveProperty('confirmSel');
    expect(d).toHaveProperty('oddsSel');
    expect(d).toHaveProperty('slipSel');
    expect(d.autoCashout).toEqual({});
    expect(d.accounts).toEqual({});
  });
});
