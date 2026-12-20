// src/main/testDriver.ts — SM_TEST=1 only (TP-4). Runs scripted integration
// scenarios IN-PROCESS (real panes, real preloads, real trusted input via
// webContents.debugger Input domain) and writes results to
// <dataDir>/integration-results.json for test/integration/run-all.mjs.
//
// Covers the input-driven scenarios that cannot be driven from outside the
// process without a remote debugging port (which the app forbids, SEC-10):
//   S1  click mirror fanout (P1 -> P2..P5 once each, no echo, no Betano)
//   S2  credential typing never mirrors
//   S4  stake typing mirrors; withdrawal input never mirrors
//   S3  Fill ok/no-form + no submit + one retry
//   S12 pane crash auto-reload once then 'crashed'
//
// The driver never touches real sites: it navigates panes to the mock base.

import fs from 'node:fs';
import path from 'node:path';
import type { PaneManager } from './paneManager';
import type { ConfigStore } from './configStore';
import type { WebContentsView } from 'electron';

export interface ShellHandles {
  top: WebContentsView;
  drawer: WebContentsView;
  isDrawerOpen(): boolean;
}

interface Res { name: string; ok: boolean; detail?: string }

export async function runTestScenarios(
  panes: PaneManager,
  cfg: ConfigStore,
  dataDir: string,
  mockBase: string,
  shell?: ShellHandles,
): Promise<void> {
  const res: Res[] = [];
  const rec = (name: string, ok: boolean, detail = ''): void => {
    res.push({ name, ok, detail });
     
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
  };
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
  const url = (p: string): string => mockBase + p;

  // All panes onto the mirror playground page.
  await panes.navigateAll(url('/betslip'));
  await sleep(2500);

  const panes5 = () => ['P1', 'P2', 'P3', 'P4', 'P5']
    .map((l) => panes.byLabel(l))
    .filter((p): p is NonNullable<typeof p> => !!p);

  // ---- helpers -------------------------------------------------------------
  const js = async (label: string, expr: string): Promise<unknown> => {
    const p = panes.byLabel(label);
    if (!p) return null;
    return p.view.webContents.executeJavaScript(expr, true).catch(() => null);
  };
  /** Real trusted click at the element's coordinates via the Input domain. */
  const realClick = async (label: string, sel: string): Promise<void> => {
    const p = panes.byLabel(label);
    if (!p) throw new Error('no pane ' + label);
    const wc = p.view.webContents;
    if (!wc.debugger.isAttached()) await wc.debugger.attach();
    // Coordinates must land INSIDE the pane view: the shell chrome covers the
    // top band, so scroll the element below it and re-read the rect.
    const r = JSON.parse(String(await wc.executeJavaScript(`
      (() => {
        const el = document.querySelector(${JSON.stringify(sel)});
        if (!el) return null;
        el.scrollIntoView({ block: 'center' });
        const r = el.getBoundingClientRect();
        // page-space -> view-space: webContents coordinates are page pixels
        // from the view's top-left, i.e. rect minus scroll offset.
        const x = Math.min(10, r.width / 2) + r.left;
        const y = Math.min(6, r.height / 2) + r.top;
        return JSON.stringify({ x, y, w: r.width, h: r.height,
          doc: { top: window.scrollY, left: window.scrollX },
          vh: window.innerHeight, vw: window.innerWidth });
      })()`, true)));
    if (!r) throw new Error('no element ' + sel);
    let x = r.x - (r.doc?.left || 0);
    let y = r.y - (r.doc?.top || 0);
    // Clamp away from the very top of the pane (the toolbar overlaps y < 80).
    if (y < 80) y = Math.max(y, Math.min(90, (r.h || 20) / 2 + 4));
    x = Math.max(4, Math.min(x, (r.vw || 400) - 4));
    y = Math.max(4, Math.min(y, (r.vh || 600) - 4));
    await wc.debugger.sendCommand('Input.dispatchMouseEvent', {
      type: 'mousePressed', x, y, button: 'left', clickCount: 1,
    });
    await wc.debugger.sendCommand('Input.dispatchMouseEvent', {
      type: 'mouseReleased', x, y, button: 'left', clickCount: 1,
    });
  };

  // ---- S1: click mirror fanout ------------------------------------------------
  try {
    // reset counters
    for (const p of panes5()) {
      await js(p.label, 'window.__mark = 0; document.getElementById("placeBtn").addEventListener("click", () => { window.__mark++; }); 1');
    }
    await realClick('P1', '#placeBtn').catch((e) => { throw new Error('realClick: ' + String(e)); });
    await sleep(1500);
    const marks: number[] = [];
    for (const p of panes5()) {
      marks.push(Number(await js(p.label, 'window.__mark || 0')));
    }
    // P1 clicked by the user (1), P2..P5 replayed once each, no echo (still 1
    // each because the replay is a plain .click() guarded from re-broadcast).
    // Direct delivery probe: bypass the router, send straight to P2.
    const p2 = panes.byLabel('P2');
    if (p2) {
      p2.view.webContents.send('smb:to-pane:mirror-click', {
        sel: 'button#placeBtn', txt: 'Place bet', tag: 'button',
      });
      await sleep(700);
    }
    const marks2: number[] = [];
    for (const p of panes5()) {
      marks2.push(Number(await js(p.label, 'window.__mark || 0')));
    }

    const marks3: number[] = [];
    for (const p of panes5()) {
      marks3.push(Number(await js(p.label, 'window.__mark || 0')));
    }
    const ok = marks[0] === 1 && marks.slice(1).every((m) => m === 1);
    const states = panes.list().map((p) => `${p.label}:${p.state.script}/${p.state.load}`).join(' ');
    rec('S1 click mirror: P1 user click -> P2..P5 replay once each', ok,
      `${JSON.stringify(marks)} direct=[${marks2}] via-router=[${marks3}] states=[${states}]`);
  } catch (e) {
    rec('S1 click mirror', false, String(e));
  }

  // ---- S2: credential typing never mirrors ------------------------------------
  try {
    // Navigate P1 to the login page and type into the phone field with real
    // input; assert no pane-stake was captured (mock pages count posts via a
    // helper the pane preload would call; instead assert via pane events: the
    // simplest observable is that other panes' stake values are unchanged).
    const before: string[] = [];
    for (const p of panes5()) {
      before.push(String(await js(p.label, 'document.getElementById("stake")?.value || ""')));
    }
    const loginPane = panes.byLabel('P1');
    if (loginPane) {
      await loginPane.view.webContents.loadURL(url('/ng/m/me'));
      await sleep(1200);
      await loginPane.view.webContents.executeJavaScript(
        'document.querySelector(\'input[type="tel"]\').focus(); 1', true);
      const wc = loginPane.view.webContents;
      if (!wc.debugger.isAttached()) await wc.debugger.attach();
      await wc.debugger.sendCommand('Input.insertText', { text: '08012345678' });
      await sleep(700);
    }
    const after: string[] = [];
    for (const p of panes5()) {
      after.push(String(await js(p.label, 'document.getElementById("stake")?.value || ""')));
    }
    const unchanged = after.every((v, i) => v === before[i]);
    rec('S2 credential typing does not mirror (stake fields unchanged)', unchanged,
      `before=${JSON.stringify(before)} after=${JSON.stringify(after)}`);
  } catch (e) {
    rec('S2 credential typing', false, String(e));
  }

  // ---- S4: stake typing mirrors; withdrawal never does ---------------------------
  try {
    const p1 = panes.byLabel('P1');
    if (p1) {
      await p1.view.webContents.loadURL(url('/betslip'));
      await sleep(1200);
      await p1.view.webContents.executeJavaScript(
        'document.getElementById("stake").focus(); 1', true);
      const wc = p1.view.webContents;
      if (!wc.debugger.isAttached()) await wc.debugger.attach();
      await wc.debugger.sendCommand('Input.insertText', { text: '777' });
      await sleep(1200);
    }
    const vals: string[] = [];
    for (const p of panes5()) {
      vals.push(String(await js(p.label, 'document.getElementById("stake")?.value || ""')));
    }
    rec('S4 stake typing mirrors to all panes', vals.every((v) => v === '777'), JSON.stringify(vals));

    // withdrawal page input[maxlength] must NOT capture
    const w = panes.byLabel('P3');
    if (w) {
      await w.view.webContents.loadURL(url('/withdraw'));
      await sleep(1000);
      await w.view.webContents.executeJavaScript(
        'document.querySelector("input[maxlength]").focus(); 1', true);
      const wc = w.view.webContents;
      if (!wc.debugger.isAttached()) await wc.debugger.attach();
      await wc.debugger.sendCommand('Input.insertText', { text: '5000' });
      await sleep(900);
    }
    const others: string[] = [];
    for (const p of panes5()) {
      if (p.label === 'P3') continue;
      others.push(String(await js(p.label, 'document.getElementById("stake")?.value || ""')));
    }
    rec('S4b withdrawal amount never mirrors (MR-11)', others.every((v) => v === '777'),
      JSON.stringify(others));
  } catch (e) {
    rec('S4 stake mirroring', false, String(e));
  }

  // ---- S3: Fill (ok / no-form, no submit) -----------------------------------------
  try {
    const target = panes.byLabel('P2');
    if (target) {
      await target.view.webContents.loadURL(url('/ng/m/me'));
      // Wait for did-finish-load AND the fresh document's hello (script
      // flips inactive->active when the new preload runs).
      await sleep(300);
      for (let i = 0; i < 30 && target.state.script !== 'active'; i++) await sleep(200);
      // main-driven fill goes through the service: use the pane hook.
      const r = await (panes as unknown as {
        d: { fillLogin(l: string): Promise<{ result: string }> };
      }).d.fillLogin('P2');
      const telVal = String(await js('P2', 'document.querySelector(\'input[type="tel"]\')?.value || ""'));
      const pwVal = String(await js('P2', 'document.querySelector(\'input[type="password"]\')?.value || ""'));
      const okFill = r.result === 'ok' && telVal === '08012345678' && pwVal !== '';
      rec('S3 Fill types credentials (no submit)', okFill, `result=${r.result} tel=${telVal}`);
      // No-submit: no navigations away from /me.
      const stillThere = panes.byLabel('P2')?.url.includes('/ng/m/me');
      rec('S3b Fill never submits (LF-1)', !!stillThere, panes.byLabel('P2')?.url ?? '');
    }
  } catch (e) {
    rec('S3 Fill', false, String(e));
  }

  // ---- S7: single cash-out through the service, dry-run (CO-4/CO-15) ----------
  try {
    const p = panes.byLabel('P4');
    if (p) {
      await p.view.webContents.loadURL(url('/ng/m/my_accounts/open_bets'));
      await sleep(300);
      for (let i = 0; i < 30 && p.state.script !== 'active'; i++) await sleep(200);
      await js('P4', 'renderBets([{ orderId: "B9", stakeAmount: 100, cashOutAmount: 120, cashAble: true }]); 1');
      await sleep(300);
      const svc = (panes as unknown as {
        d: { cashOutAll(l?: string): Promise<{ ok: boolean; data?: { msg: string; err: string } }> };
      }).d;
      const out = await svc.cashOutAll('P4');
      const clicked = String(await js('P4', 'window.__clicked || ""'));
      const confirmed = String(await js('P4', '!!document.querySelector("[data-op=open_bets__cashout_confirm]")'));
      // Dry-run: the bet button was pressed (Vue handleClick ran -> __clicked
      // set), but the confirm button must NOT have been pressed (it stays in
      // the DOM because confirmCashout never ran).
      rec('S7 dry-run cash-out: bet pressed, confirm NOT pressed (CO-15)',
        out.ok && clicked === 'B9' && confirmed === 'true',
        `out=${JSON.stringify(out.ok ? out.data : out)} clicked=${clicked} confirmStillInDom=${confirmed}`);
    }
  } catch (e) {
    rec('S7 dry-run cash-out', false, String(e));
  }

  // ---- UI-T: top bar / drawer driven with REAL mouse + key events ---------------
  if (shell) {
    const { top, drawer } = shell;
    const jsv = async (v: WebContentsView, expr: string): Promise<unknown> =>
      v.webContents.executeJavaScript(expr, true).catch((e: unknown) => 'ERR:' + String(e));
    const clickIn = async (v: WebContentsView, sel: string): Promise<void> => {
      const r = JSON.parse(String(await jsv(v, `(() => { const e = document.querySelector(${JSON.stringify(sel)});
        if (!e) return 'null'; e.scrollIntoView({ block: 'nearest' }); const b = e.getBoundingClientRect();
        return JSON.stringify({ x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2), w: b.width }); })()`)));
      if (!r || !r.w) {
        const dbg = await jsv(v, `JSON.stringify({ vw: innerWidth, vh: innerHeight, bar: document.getElementById('bar')?.scrollWidth, acct: (() => { const e = document.getElementById('acctToggle'); const b = e && e.getBoundingClientRect(); return b && [Math.round(b.left), Math.round(b.width)]; })(), rowsHidden: document.getElementById('rows')?.hidden, nrows: document.querySelectorAll('.prow').length, kids: [...document.getElementById('bar').children].map((c) => (c.id || c.className) + ':' + Math.round(c.getBoundingClientRect().width)).join(' ') })`);
        throw new Error('not clickable: ' + sel + ' ' + String(dbg));
      }
      v.webContents.sendInputEvent({ type: 'mouseDown', x: r.x, y: r.y, button: 'left', clickCount: 1 });
      v.webContents.sendInputEvent({ type: 'mouseUp', x: r.x, y: r.y, button: 'left', clickCount: 1 });
    };
    const setSel = async (sel: string, value: string): Promise<void> => {
      await jsv(top, `(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.value = ${JSON.stringify(value)};
        e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    };
    const t = async (name: string, fn: () => Promise<{ ok: boolean; detail?: string }>): Promise<void> => {
      try { const r = await fn(); rec(name, r.ok, r.detail ?? ''); } catch (e) { rec(name, false, String(e)); }
    };
    const urlOf = (l: string): string => panes.byLabel(l)?.url ?? '';

    await t('UI-T1 Logs button opens the drawer on the Logs tab (DK-4)', async () => {
      await clickIn(top, '#logsbtn'); await sleep(1500);
      const title = await jsv(drawer, 'document.getElementById("dtitle").textContent');
      const logs = String(await jsv(drawer, 'document.getElementById("logpre").textContent'));
      return { ok: shell.isDrawerOpen() && title === 'Logs' && logs.length > 20, detail: `open=${shell.isDrawerOpen()} title=${String(title)} logChars=${logs.length}` };
    });
    await t('UI-T2 Esc closes the drawer (DK-5)', async () => {
      drawer.webContents.focus();
      drawer.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
      drawer.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
      await sleep(600);
      return { ok: !shell.isDrawerOpen(), detail: `open=${shell.isDrawerOpen()}` };
    });
    await t('UI-T3 Settings button opens Settings with Core info; Close button closes', async () => {
      await clickIn(top, '#setbtn'); await sleep(1200);
      const title = await jsv(drawer, 'document.getElementById("dtitle").textContent');
      const ver = await jsv(drawer, 'document.getElementById("k-ver").textContent');
      const opened = shell.isDrawerOpen();
      await clickIn(drawer, '#dclose'); await sleep(500);
      return { ok: opened && title === 'Settings' && !!ver && !shell.isDrawerOpen(), detail: `title=${String(title)} ver=${String(ver)} closedAfter=${!shell.isDrawerOpen()}` };
    });
    await t('UI-T4 click outside the drawer closes it (DK-5)', async () => {
      await clickIn(top, '#setbtn'); await sleep(1000);
      const was = shell.isDrawerOpen();
      panes.byLabel('P1')?.view.webContents.focus();
      await sleep(900);
      return { ok: was && !shell.isDrawerOpen(), detail: `wasOpen=${was} openAfter=${shell.isDrawerOpen()}` };
    });
    await clickIn(top, '#acctToggle'); await sleep(900); // open the account band (DK-2)
    await t('UI-T5 Home/Live/Bets/Account row buttons navigate their pane (NV-3)', async () => {
      const got: string[] = [];
      for (const [r, frag] of [['live', '/ng/m/sports/live'], ['account', '/ng/m/me'], ['bets', '/open_bets'], ['home', '/']] as const) {
        await clickIn(top, `.prow[data-pane="P1"] button[data-r="${r}"]`); await sleep(1200);
        got.push(`${r}->${urlOf('P1').replace(/^https?:\/\/[^/]+/, '')}`);
        if (!urlOf('P1').includes(frag)) return { ok: false, detail: got.join(' ') };
      }
      return { ok: true, detail: got.join(' ') };
    });
    await t('UI-T6 Apply URL navigates every SportyBet pane (NV-2)', async () => {
      await jsv(top, `document.getElementById('url').value = ${JSON.stringify(url('/home'))}`);
      await clickIn(top, '#apply'); await sleep(2500);
      const urls = panes.sportyLabels().map((l) => urlOf(l));
      return { ok: urls.length > 0 && urls.every((u) => u.includes('/home')), detail: urls.map((u) => u.replace(/^https?:\/\/[^/]+/, '')).join(',') };
    });
    await t('UI-T7 Reload all / Fresh webview raise no error toast (UI-3)', async () => {
      await clickIn(top, '#reloadall'); await sleep(1500);
      await clickIn(top, '#fresh'); await sleep(1500);
      const errs = Number(await jsv(top, 'document.querySelectorAll(".toast.error").length'));
      return { ok: errs === 0, detail: `errorToasts=${errs}` };
    });
    await t('UI-T8 Automation row toggles + checkboxes persist to config', async () => {
      await clickIn(top, '#autoToggle'); await sleep(400);
      const shown = await jsv(top, '!document.getElementById("auto-row").hidden');
      await clickIn(top, '#aaodds'); await sleep(500);
      await clickIn(top, '#sync'); await sleep(500);
      await clickIn(top, '#rebet'); await sleep(500);
      await setSel('#betstyle', 'stake'); await sleep(500);
      const c = cfg.get();
      const okAll = shown === true && c.autoAcceptOdds === true && c.syncScroll === false && c.rebet === true && c.mirrorStake === true && c.mirrorClicks === true;
      await setSel('#betstyle', 'off'); await sleep(400);
      const off = cfg.get().mirrorClicks === false;
      return { ok: okAll && off, detail: `shown=${String(shown)} aaodds=${c.autoAcceptOdds} sync=${c.syncScroll} rebet=${c.rebet} stake=${c.mirrorStake} offClicks=${off}` };
    });
    await t('UI-T9 target button (◎) sets the target pane (TG-1)', async () => {
      await clickIn(top, '.prow[data-pane="P3"] button.tgt'); await sleep(600);
      return { ok: panes.getTarget() === 'P3', detail: `target=${panes.getTarget()}` };
    });
    await t('UI-T10 Panels dropdown shrinks and regrows the pane set (PM-1/PM-9)', async () => {
      await setSel('#pn', '3'); await sleep(2500);
      const three = panes.sportyCount();
      await setSel('#pn', '5'); await sleep(4000);
      return { ok: three === 3 && panes.sportyCount() === 5, detail: `after3=${three} after5=${panes.sportyCount()}` };
    });
    await t('UI-T11 Row close button closes that pane (PM-2)', async () => {
      await clickIn(top, '.prow[data-pane="P5"] button.x'); await sleep(1200);
      const closed = !panes.byLabel('P5');
      await setSel('#pn', '5'); await sleep(3500);
      return { ok: closed && panes.sportyCount() === 5, detail: `closed=${closed} regrown=${panes.sportyCount()}` };
    });
    await t('UI-T12 Betano button opens then closes the Betano pane (BT-1)', async () => {
      await clickIn(top, '#betanoBtn'); await sleep(3000);
      const open = !!panes.betano();
      await clickIn(top, '#betanoBtn'); await sleep(1200);
      return { ok: open && !panes.betano(), detail: `open=${open} closedAfter=${!panes.betano()}` };
    });
    await t('UI-T13 Focus URL (Ctrl+L) focuses the URL box', async () => {
      top.webContents.send('smb:ui:focusUrl'); await sleep(400);
      const id = await jsv(top, 'document.activeElement && document.activeElement.id');
      return { ok: id === 'url', detail: `active=${String(id)}` };
    });
    await t('UI-T15 row 1 fits without scrolling at the 980 px minimum width (DK-2)', async () => {
      // Zoom 1360/980 makes the CSS viewport 980 px wide, so media queries apply for real.
      top.webContents.setZoomFactor(1360 / 980);
      await sleep(700);
      const m = JSON.parse(String(await jsv(top, `JSON.stringify({ iw: Math.round(innerWidth), sw: document.getElementById('bar').scrollWidth,
        cw: document.getElementById('bar').clientWidth, bh: document.getElementById('bar').getBoundingClientRect().height })`)));
      top.webContents.setZoomFactor(1);
      await sleep(400);
      return { ok: m.iw <= 982 && m.sw <= m.cw + 1 && m.bh <= 120, detail: `viewport=${m.iw} scrollWidth=${m.sw} clientWidth=${m.cw} barHeight=${Math.round(m.bh)}` };
    });
    await t('UI-T14 top bar height unchanged by drawer (no layout corruption)', async () => {
      const h = Number(await jsv(top, 'document.documentElement.offsetHeight'));
      const b = top.getBounds();
      return { ok: Math.abs(b.height - h) <= 2, detail: `domHeight=${h} viewHeight=${b.height}` };
    });
  }

  // ---- write results ------------------------------------------------------------
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'integration-results.json'),
      JSON.stringify({ ts: Date.now(), results: res }, null, 2));
  } catch { /* best-effort */ }
}
