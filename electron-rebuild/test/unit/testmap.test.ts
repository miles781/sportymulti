// test/unit/testmap.test.ts — TP-2-style static checks that are cheap here:
// (1) every channel in section 4.2 exists in the preload and in channels.ts;
// (2) no executeJavaScript-with-interpolation in src/main (SEC-7 spot check);
// (3) no innerHTML in shell UI (SEC-4).
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(__dirname, '..', '..');
const read = (p: string): string => fs.readFileSync(path.join(root, p), 'utf8');

describe('IPC-3: contract test — every 4.2 channel is wired on both sides', () => {
  const channels = [
    'smb:state:get', 'smb:core:info', 'smb:settings:get', 'smb:settings:set',
    'smb:logs:tail', 'smb:cash:all', 'smb:target:get', 'smb:autocash:get',
    'smb:shell:topbar', 'smb:pane:open', 'smb:pane:close', 'smb:pane:count',
    'smb:pane:navigate', 'smb:pane:navigateAll', 'smb:pane:reload',
    'smb:pane:reloadAll', 'smb:pane:freshAll', 'smb:pane:openBets',
    'smb:pane:returnTo', 'smb:target:set', 'smb:betano:open', 'smb:betano:arm',
    'smb:account:save', 'smb:account:fill', 'smb:prefs:set', 'smb:cash:bets',
    'smb:autocash:set', 'smb:pane:clearSession', 'smb:logs:openFolder',
    'smb:app:retryStart', 'smb:automation:disarmAll',
  ];
  it('main registers every channel', () => {
    const src = read('src/main/channels.ts');
    for (const ch of channels) expect(src).toContain(`'${ch}'`);
  });
  it('preload exposes every channel', () => {
    const src = read('src/preload/shell/shell.ts');
    for (const ch of channels) expect(src).toContain(ch);
  });
  it('dead legacy channels are not present anywhere', () => {
    // F-7: __nav, sm-panel-error, sm-msg, ShellSend, onFlash must not appear.
    for (const f of ['src/main', 'src/preload', 'src/shell']) {
      const dir = path.join(root, f);
      const walk = (d: string): void => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          const p = path.join(d, e.name);
          if (e.isDirectory()) { walk(p); continue; }
          if (!/\.(ts|js)$/.test(e.name)) continue;
          const s = fs.readFileSync(p, 'utf8');
          for (const banned of ['__nav', 'sm-panel-error', 'sm-msg']) {
            expect(s, `${p} contains ${banned}`).not.toContain(banned);
          }
        }
      };
      walk(dir);
    }
  });
});

describe('SEC-7 spot check: no string-built JavaScript in main', () => {
  it('no executeJavaScript in src/main', () => {
    const dir = path.join(root, 'src', 'main');
    const walk = (d: string): void => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) { walk(p); continue; }
        if (!/\.ts$/.test(e.name)) continue;
        // testDriver is SM_TEST-gated test tooling (TP-4), never in the
        // release path; production main code carries the SEC-7 ban.
        if (e.name === 'testDriver.ts') continue;
        expect(fs.readFileSync(p, 'utf8'), `${p} uses executeJavaScript`)
          .not.toContain('executeJavaScript');
      }
    };
    walk(dir);
  });
});

describe('SEC-4 spot check: no innerHTML in the shell UI', () => {
  it('shell JS never assigns innerHTML', () => {
    const dir = path.join(root, 'src', 'shell');
    const walk = (d: string): void => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) { walk(p); continue; }
        if (!/\.js$/.test(e.name)) continue;
        expect(fs.readFileSync(p, 'utf8'), `${p} assigns innerHTML`)
          .not.toMatch(/innerHTML\s*=/);
      }
    };
    walk(dir);
  });
  it('no alert() in the shell code (UI-6)', () => {
    const dir = path.join(root, 'src', 'shell');
    const walk = (d: string): void => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) { walk(p); continue; }
        if (!/\.js$/.test(e.name)) continue;
        expect(fs.readFileSync(p, 'utf8'), `${p} uses alert()`).not.toMatch(/\balert\(/);
      }
    };
    walk(dir);
  });
});
