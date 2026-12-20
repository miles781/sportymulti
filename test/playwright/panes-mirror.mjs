/* global window, document, innerWidth, innerHeight */
// test/playwright/panes-mirror.mjs — Playwright (CDP) end-to-end test of the
// Panels selector (1..5, layout) and mirroring (click, stake, scroll, bet style,
// credential exclusion) driven through the real top bar with real input events.
// Run: npm run test:pw   (Linux CI: xvfb-run -a npm run test:pw)
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..');
const ELECTRON = createRequire(import.meta.url)('electron');
const PORT = 9400 + Math.floor(Math.random() * 400);
const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- mock site ---------------------------------------------------------------
const html = (b) => `<!doctype html><meta charset="utf-8"><body style="margin:0">${b}</body>`;
const pages = {
  '/home': html('<h3>home</h3>'),
  '/betslip': html(`<input id="stake" maxlength="5" placeholder="Enter stake">
    <div data-op="betslip_bar"><span class="betslip-badge">3</span></div>
    <button id="placeBtn" style="width:120px;height:40px">Place bet</button>`),
  '/me': html('<input type="tel" id="phone" placeholder="Phone number"><input type="password" id="pw" placeholder="Password">'),
  '/scroll': html('<div style="height:4000px;background:linear-gradient(#fff,#888)">tall</div>'),
};
const server = http.createServer((req, res) => {
  const route = req.url.split('?')[0];
  if (route === '/hang') { // headers + partial body, never finishes: a stuck real site
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.write('<!doctype html><body>loading forever...');
    return;
  }
  const body = pages[route];
  if (!body) { res.writeHead(404); res.end('no'); return; }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(body);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

// ---- boot the app ---------------------------------------------------------------
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'smpw-'));
const env = {
  ...process.env, SM_USER_DATA: dataDir, SM_TEST: '1', SM_ALLOW_CDP: '1',
  SM_TEST_NO_DRIVER: '1', SM_MOCK_PORT: String(server.address().port), SM_DRY_RUN: '1',
  DISPLAY: process.env.DISPLAY || ':99', ELECTRON_DISABLE_SECURITY_WARNINGS: '1',
};
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(ELECTRON, ['.', '--no-sandbox', `--remote-debugging-port=${PORT}`], { cwd: ROOT, env, stdio: 'ignore' });
let browser = null;
const finish = async (code) => {
  try { await browser?.close(); } catch { /* */ }
  child.kill(); server.close();
  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} passed`);
  process.exit(code ?? (passed === results.length ? 0 : 1));
};
process.on('unhandledRejection', (e) => { console.log('FATAL', String(e)); void finish(1); });

for (let i = 0; i < 40 && !browser; i++) {
  await sleep(500);
  try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`, { timeout: 8000 }); } catch { /* retry */ }
}
if (!browser) { console.log('FAIL could not attach over CDP'); await finish(1); }

const allPages = () => browser.contexts().flatMap((c) => c.pages());
const top = () => allPages().find((p) => p.url().includes('chrome-top'));
const panePages = () => allPages().filter((p) => p.url().startsWith(base));
async function waitFor(fn, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { if (await fn()) return true; } catch { /* retry */ } await sleep(200); }
  return false;
}
await waitFor(() => top() && panePages().length === 5, 20000);

const setPanes = async (n) => {
  await top().selectOption('#pn', String(n));
  const ok = await waitFor(() => panePages().length === n, 12000);
  await sleep(1200);
  return ok;
};
const gotoAll = async (p) => {
  await top().fill('#url', base + p);
  await top().click('#apply');
  await sleep(2500);
  return waitFor(async () => {
    const ps = panePages();
    return ps.length > 0 && ps.every((x) => x.url().endsWith(p));
  }, 10000);
};
const val = (page, expr) => page.evaluate(expr);
const betStyle = async (v) => {
  if (await top().evaluate(() => document.getElementById('auto-row').hidden)) await top().click('#autoToggle');
  await top().selectOption('#betstyle', v);
  await sleep(700);
};

// ---- 1. Panels selector: 1..5, layout widths (PM-1, PM-4, PM-9, PM-15) ---------------
const W = await top().evaluate(() => innerWidth);
for (const n of [3, 1, 4, 2, 5]) {
  const ok = await setPanes(n);
  const widths = [];
  for (const p of panePages()) widths.push(await p.evaluate(() => innerWidth));
  const expect = Math.floor((W - 8 * (n - 1)) / n);
  const shown = await top().evaluate(() => document.getElementById('pn').value);
  const rows = await top().evaluate(() => document.querySelectorAll('.prow').length);
  check(`Panels=${n}: ${n} pane views, selector shows ${n}, ${n} account rows`, ok && shown === String(n) && rows === n, `views=${panePages().length} selector=${shown} rows=${rows}`);
  check(`Panels=${n}: equal columns of ${expect}px (PM-4)`, widths.length === n && widths.every((w) => Math.abs(w - expect) <= 1), `widths=${widths.join(',')} W=${W}`);
}
// rapid changes settle on the last value (PM-15)
await top().selectOption('#pn', '5'); await top().selectOption('#pn', '1'); await top().selectOption('#pn', '4');
check('Panels rapid 5→1→4 settles on 4 (PM-15)', await waitFor(() => panePages().length === 4, 15000), `views=${panePages().length}`);
await setPanes(5);

// ---- 2. Click mirroring at every pane count, from first / middle / last ----------------
const counters = async () => {
  const out = [];
  for (const p of panePages()) out.push(Number(await val(p, 'window.__n || 0')));
  return out;
};
const arm = async () => {
  for (const p of panePages()) {
    await p.evaluate(() => { window.__n = 0; if (!window.__armed) { window.__armed = 1; document.getElementById('placeBtn').addEventListener('click', () => { window.__n++; }); } });
  }
};
const clickPane = async (p) => {
  const b = await p.locator('#placeBtn').boundingBox();
  await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
};
await betStyle('stake'); // clicks + stake
for (const n of [5, 3, 2, 4, 1]) {
  await setPanes(n);
  await gotoAll('/betslip');
  await arm();
  const ps = panePages();
  const picks = [...new Set([0, Math.floor(ps.length / 2), ps.length - 1])];
  for (const idx of picks) {
    await arm();
    await clickPane(ps[idx]);
    await waitFor(async () => (await counters()).every((x) => x >= 1), 8000);
    await sleep(500); // allow a late duplicate (echo) to show up
    const c = await counters();
    const expected = ps.map(() => 1);
    check(`Mirror n=${n}: click in pane #${idx + 1} reaches all ${n} panes exactly once`, JSON.stringify(c) === JSON.stringify(expected), `counts=[${c}]`);
  }
}
await setPanes(5); await gotoAll('/betslip'); await arm();

// ---- 3. Stake typing mirrors; credentials and (inherent) exclusion -------------------------
{
  const ps = panePages();
  await ps[2].click('#stake');
  await ps[2].keyboard.type('250', { delay: 40 });
  await waitFor(async () => { for (const p of ps) { if (await val(p, 'document.getElementById("stake").value') !== '250') return false; } return true; }, 8000);
  const vals = [];
  for (const p of ps) vals.push(await val(p, 'document.getElementById("stake").value'));
  check('Stake typed in pane #3 mirrors to all 5 panes', vals.every((v) => v === '250'), `values=[${vals}]`);
}
await gotoAll('/me');
{
  const ps = panePages();
  await ps[0].click('#phone');
  await ps[0].keyboard.type('08012345678', { delay: 30 });
  await ps[0].click('#pw');
  await ps[0].keyboard.type('secret', { delay: 30 });
  await sleep(1200);
  const others = [];
  for (const p of ps.slice(1)) others.push(await val(p, 'document.getElementById("phone").value + "|" + document.getElementById("pw").value'));
  check('Login phone/password never mirror to other panes (MR-10)', others.every((v) => v === '|'), `others=[${others}]`);
}

// ---- 4. Scroll sync on/off ---------------------------------------------------------------------------
await gotoAll('/scroll');
{
  const ps = panePages();
  const sy = async () => { const o = []; for (const p of ps) o.push(Math.round(await val(p, 'scrollY'))); return o; };
  const src = ps[1];
  const bb = await src.evaluate(() => ({ w: innerWidth, h: innerHeight }));
  await src.mouse.move(bb.w / 2, bb.h / 2);
  await src.mouse.wheel(0, 600);
  await waitFor(async () => (await sy()).every((y) => y > 50), 8000);
  const on = await sy();
  check('Sync scroll ON: scrolling pane #2 moves the other panes', on[1] > 100 && on.filter((y, i) => i !== 1).every((y) => y > 50), `scrollY=[${on}]`);
  if (await top().evaluate(() => document.getElementById('auto-row').hidden)) await top().click('#autoToggle');
  await top().uncheck('#sync');
  await sleep(700);
  await gotoAll('/scroll');
  const ps2 = panePages();
  await ps2[1].mouse.move(bb.w / 2, bb.h / 2);
  await ps2[1].mouse.wheel(0, 600);
  await sleep(1500);
  const off = [];
  for (const p of ps2) off.push(Math.round(await val(p, 'scrollY')));
  check('Sync scroll OFF: only the scrolled pane moves', off[1] > 100 && off.filter((y, i) => i !== 1).every((y) => y < 5), `scrollY=[${off}]`);
  await top().check('#sync');
  await sleep(500);
}

// ---- 5. Bet style: off / clicks / stake -------------------------------------------------------------------
await gotoAll('/betslip');
const styleProbe = async (wantClicks, wantStake) => {
  await arm();
  const ps = panePages();
  for (const p of ps) await p.evaluate(() => { document.getElementById('stake').value = ''; });
  await clickPane(ps[0]);
  if (wantClicks) await waitFor(async () => (await counters()).every((x) => x >= 1), 8000);
  await sleep(700);
  const clicks = await counters();
  await ps[3].click('#stake');
  await ps[3].keyboard.type('77', { delay: 40 });
  if (wantStake) await waitFor(async () => { for (const p of ps) { if (await val(p, 'document.getElementById("stake").value') !== '77') return false; } return true; }, 8000);
  await sleep(700);
  const stakes = [];
  for (const p of ps) stakes.push(await val(p, 'document.getElementById("stake").value'));
  return { clicks, stakes };
};
for (const [style, wantClicks, wantStake] of [['off', false, false], ['clicks', true, false], ['stake', true, true]]) {
  await betStyle(style);
  const { clicks, stakes } = await styleProbe(wantClicks, wantStake);
  const clicksOk = wantClicks ? clicks.every((c) => c === 1) : clicks.slice(1).every((c) => c === 0);
  const stakeOk = wantStake ? stakes.every((v) => v === '77') : stakes.filter((_, i) => i !== 3).every((v) => v === '');
  check(`Bet style "${style}": clicks ${wantClicks ? 'mirror' : 'stay local'}, stake ${wantStake ? 'mirrors' : 'stays local'}`, clicksOk && stakeOk, `clicks=[${clicks}] stakes=[${stakes}]`);
}

// ---- 6. After shrinking then regrowing, new panes still mirror ----------------------------------------------------
await betStyle('stake');
await setPanes(2); await setPanes(5);
await gotoAll('/betslip'); await arm();
{
  const ps = panePages();
  await clickPane(ps[4]);
  await waitFor(async () => (await counters()).every((x) => x >= 1), 8000);
  await sleep(500);
  const c = await counters();
  check('After 5→2→5 the regrown panes mirror clicks too', c.length === 5 && c.every((x) => x === 1), `counts=[${c}]`);
}
await finish();
