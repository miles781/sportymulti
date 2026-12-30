// Spike S-1 (TRD 14 phase 0): isolated-world capture/replay plus
// executeInMainWorld Vue click on the mock page. Proves AD-4 / RK-1.
// Run: DISPLAY=:99 npx electron spikes/s1-mirror-and-mainworld.mjs --no-sandbox
import { app, BaseWindow, WebContentsView, ipcMain } from 'electron';
import { fileURLToPath } from 'node:url';
import { startMockSite } from './mocksite/server.mjs';

const panePreload = fileURLToPath(new URL('./s1-pane-preload.cjs', import.meta.url));

app.commandLine.appendSwitch('no-sandbox');
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : ''));
};

app.whenReady().then(async () => {
  const { port } = await startMockSite();
  const win = new BaseWindow({ width: 1000, height: 800, show: true });
  await new Promise((r) => setTimeout(r, 400)); // let the window map under Xvfb

  const mkView = () => new WebContentsView({ webPreferences: {
    sandbox: true, contextIsolation: true, nodeIntegration: false,
    preload: panePreload,
  }});
  const from = mkView();
  const to = mkView();
  win.contentView.addChildView(from);
  win.contentView.addChildView(to);
  // side-by-side so input coordinates are unambiguous
  from.setBounds({ x: 0, y: 0, width: 500, height: 800 });
  to.setBounds({ x: 500, y: 0, width: 500, height: 800 });

  // Minimal MirrorRouter: capture posts, replay to the other pane only.
  const posts = [];
  ipcMain.on('smb:pane:click', (ev, msg) => {
    posts.push(msg);
    for (const v of [from, to]) {
      if (v.webContents.id !== ev.sender.id) {
        v.webContents.send('smb:to-pane:mirror-click', msg);
      }
    }
  });

  await Promise.all([
    from.webContents.loadURL(`http://127.0.0.1:${port}/betslip`),
    to.webContents.loadURL(`http://127.0.0.1:${port}/betslip`),
  ]);

  // 1. MR-12: a synthetic (untrusted) click dispatched from page JS must NOT post.
  await from.webContents.executeJavaScript(
    "document.querySelector('#stake').click(); 'done'");
  await new Promise((r) => setTimeout(r, 250));
  check('S1a MR-12: synthetic page click does not mirror', posts.length === 0,
    `posts=${posts.length}`);

  // 2. Trusted capture: the preload exposes a test-only hook (not to the page)
  //    that fires a REAL trusted click — in production only CDP/user input
  //    produces these. Simulate with input dispatch from the preload world
  //    using webContents-level input events (what Playwright does).
  const stakeRect = await from.webContents.executeJavaScript(
    "JSON.stringify(document.querySelector('#stake').getBoundingClientRect())");
  const r = JSON.parse(stakeRect);
  // Send a real input event through the OS-level input pipeline.
  await from.webContents.debugger.attach();
  await from.webContents.debugger.sendCommand('Input.dispatchMouseEvent', {
    type: 'mousePressed', x: r.x + 5, y: r.y + 5, button: 'left', clickCount: 1,
  });
  await from.webContents.debugger.sendCommand('Input.dispatchMouseEvent', {
    type: 'mouseReleased', x: r.x + 5, y: r.y + 5, button: 'left', clickCount: 1,
  });
  await new Promise((res) => setTimeout(res, 300));
  check('S1b: real trusted click IS captured and posted', posts.length === 1,
    `posts=${posts.length}`);

  // 3. Echo guard: the replayed click in pane "to" must not re-broadcast.
  await new Promise((res) => setTimeout(res, 200));
  check('S1c MR-4: replayed click is not re-broadcast', posts.length === 1,
    `posts=${posts.length}`);

  // 4. AD-4: cash.press through executeInMainWorld hits the Vue stub.
  console.log('S1 step4: loading openbets page…');
  await from.webContents.loadURL(`http://127.0.0.1:${port}/openbets`);
  console.log('S1 step4: loaded, rendering bet…');
  await from.webContents.executeJavaScript(
    `renderBets([{ orderId: 'B1', stakeAmount: 100, cashOutAmount: 120, cashAble: true }]); 'ok'`);
  console.log('S1 step4: bet rendered, waiting for preload hello…');
  // Wait until the new document's preload is listening (hello round-trip).
  await waitForHello(from);
  console.log('S1 step4: preload alive, calling rpc…');

  const rpc = await rpcCashPress(from);
  console.log('S1 step4: rpc reply', JSON.stringify(rpc));
  const vueHit = await from.webContents.executeJavaScript(
    "window.__clickedBet === 'B1' ? 'ok' : 'miss'");
  check('S1d AD-4: executeInMainWorld reaches Vue handleClick',
    rpc.ok && rpc.result === 'vue' && vueHit === 'ok',
    JSON.stringify(rpc) + ' vue=' + vueHit);

  const allPass = results.every((x) => x.ok);
  console.log(allPass ? 'S1-ALL-PASS' : 'S1-FAILURES');
  app.exit(allPass ? 0 : 1);
}).catch((e) => { console.error('S1-ERROR', e); app.exit(1); });

// Global watchdog: never hang the spike.
setTimeout(() => { console.log('S1-WATCHDOG-EXIT'); app.exit(2); }, 45000);

// Hello round-trip: proves the new document's preload is listening.
function waitForHello(view) {
  return new Promise((resolve, reject) => {
    const id = 'hello-' + Math.random().toString(36).slice(2);
    const onReply = (_ev, msg) => {
      if (msg.id !== id) return;
      ipcMain.off('smb:rpc:reply', onReply);
      resolve();
    };
    ipcMain.on('smb:rpc:reply', onReply);
    view.webContents.send('smb:rpc', { id, method: 'hello', args: {} });
    setTimeout(() => { ipcMain.off('smb:rpc:reply', onReply); reject(new Error('hello timeout')); }, 8000);
  });
}

function rpcCashPress(view) {
  return new Promise((resolve) => {
    const id = 's1-' + Math.random().toString(36).slice(2);
    const onReply = (_ev, msg) => {
      if (msg.id !== id) return;
      ipcMain.off('smb:rpc:reply', onReply);
      resolve(msg);
    };
    ipcMain.on('smb:rpc:reply', onReply);
    view.webContents.send('smb:rpc', { id, method: 'cash.press', args: {} });
    setTimeout(() => { ipcMain.off('smb:rpc:reply', onReply); resolve({ ok: false, error: 'timeout' }); }, 5000);
  });
}
