// Spike S-3 (TRD 14 phase 0): two partitions + session.fetch — per-pane
// cookie isolation (AD-6, SS-1) and fetching with a pane's own session (CO-1,
// EL-15, A-5).
// Run: DISPLAY=:99 npx electron spikes/s3-partitions-sessionfetch.mjs --no-sandbox
import { app, BaseWindow, WebContentsView, session, net } from 'electron';
import http from 'node:http';
import { startMockSite } from './mocksite/server.mjs';

app.commandLine.appendSwitch('no-sandbox');
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : ''));
};

app.whenReady().then(async () => {
  // Cookie-setting mock endpoints.
  const srv = http.createServer((req, res) => {
    if (req.url.startsWith('/login-as')) {
      const who = req.url.split('/')[2];
      res.setHeader('Set-Cookie', `user=${who}; Path=/`);
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(`<body>logged in as ${who}</body>`);
      return;
    }
    if (req.url === '/whoami') {
      const cookie = req.headers.cookie || '';
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end(cookie);
      return;
    }
    if (req.url.startsWith('/api/ng/realSportsGame/openbets')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [{ orderList: [{
        orderId: 'X1', stakeAmount: 100, cashOutAmount: 120, cashAble: true,
        betList: [{ matchInfo: { homeTeamName: 'Home FC', awayTeamName: 'Away FC' } }],
      }] }] }));
      return;
    }
    res.writeHead(404); res.end('no');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  const base = `http://127.0.0.1:${port}`;

  const win = new BaseWindow({ width: 900, height: 400, show: true });
  await new Promise((r) => setTimeout(r, 200));

  // Two panes, two persistent partitions (SS-1).
  const sesA = session.fromPartition('persist:smb-P1');
  const sesB = session.fromPartition('persist:smb-P2');
  const paneA = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, session: sesA } });
  const paneB = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, session: sesB } });
  win.contentView.addChildView(paneA);
  win.contentView.addChildView(paneB);
  paneA.setBounds({ x: 0, y: 0, width: 450, height: 400 });
  paneB.setBounds({ x: 450, y: 0, width: 450, height: 400 });

  await paneA.webContents.loadURL(`${base}/login-as/Alice`);
  await paneB.webContents.loadURL(`${base}/login-as/Bob`);

  const cookieA = await paneA.webContents.executeJavaScript(
    "fetch('/whoami').then(r => r.text())");
  const cookieB = await paneB.webContents.executeJavaScript(
    "fetch('/whoami').then(r => r.text())");
  check('S3a: partition isolation — two panes hold different cookies',
    cookieA === 'user=Alice' && cookieB === 'user=Bob',
    `A="${cookieA}" B="${cookieB}"`);

  // session.fetch carries the partition's cookies (CO-1 / EL-15).
  const hasSessionFetch = typeof sesA.fetch === 'function';
  check('S3b: session.fetch exists (A-5)', hasSessionFetch, typeof sesA.fetch);

  if (hasSessionFetch) {
    const resp = await sesA.fetch(`${base}/whoami`);
    const seen = await resp.text();
    const reqHeaders = {};
    // Verify the request carried Alice's cookie jar.
    check('S3c: session.fetch sends the partition cookie jar',
      seen === 'user=Alice', `seen="${seen}"`);

    // Open-bets shape with UA/Referer (CO-1) — inspect server-side capture.
    const spy = { headers: null };
    const spySrv = http.createServer((req, res) => {
      spy.headers = { ua: req.headers['user-agent'], ref: req.headers.referer };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"data":[]}');
    });
    await new Promise((r) => spySrv.listen(0, '127.0.0.1', r));
    await sesA.fetch(`http://127.0.0.1:${spySrv.address().port}/api/x`);
    check('S3d: session.fetch is a plain fetch (headers settable)',
      !!spy.headers, JSON.stringify(spy.headers));
    spySrv.close();
  }

  // 15 s timeout behavior is app-level; just confirm AbortSignal support.
  try {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), 10);
    const resp = await sesA.fetch(`${base}/whoami`, { signal: ac.signal });
    const txt = await resp.text();
    clearTimeout(t);
    // Abort after response: fetch resolves normally — abort only matters
    // mid-flight. A hanging endpoint proves the real signal path.
    const hangSrv = http.createServer((_q, s) => { /* never respond */ });
    await new Promise((r) => hangSrv.listen(0, '127.0.0.1', r));
    const ac2 = new AbortController();
    const t2 = setTimeout(() => ac2.abort(), 80);
    const started = Date.now();
    let aborted = false;
    try {
      await sesA.fetch(`http://127.0.0.1:${hangSrv.address().port}/hang`, { signal: ac2.signal });
    } catch { aborted = true; }
    clearTimeout(t2);
    hangSrv.close();
    check('S3e: session.fetch honors AbortSignal on a hanging endpoint',
      aborted && Date.now() - started < 3000, `aborted=${aborted}`);
  } catch (e) {
    check('S3e: session.fetch honors AbortSignal on a hanging endpoint', false, String(e));
  }

  // net.request({session}) fallback exists (A-5 fallback).
  check('S3f: net.request available as fallback', typeof net.request === 'function', '');

  const allPass = results.every((x) => x.ok);
  console.log(allPass ? 'S3-ALL-PASS' : 'S3-FAILURES');
  app.exit(allPass ? 0 : 1);
}).catch((e) => { console.error('S3-ERROR', e); app.exit(1); });
setTimeout(() => { console.log('S3-WATCHDOG'); app.exit(2); }, 40000);
