// Spike S-5 (TRD 14 phase 0, O-6): are real user clicks isTrusted while
// derived synthetic clicks are not? Does ignoring untrusted events lose any
// real action (e.g. label → input)?
// Run: DISPLAY=:99 npx electron spikes/s5-istrusted.mjs --no-sandbox
import { app, BaseWindow, WebContentsView } from 'electron';

app.commandLine.appendSwitch('no-sandbox');
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : ''));
};

app.whenReady().then(async () => {
  const win = new BaseWindow({ width: 700, height: 500, show: true });
  await new Promise((r) => setTimeout(r, 300));
  const view = new WebContentsView({ webPreferences: {
    sandbox: true, contextIsolation: true, nodeIntegration: false } });
  win.contentView.addChildView(view);
  view.setBounds({ x: 0, y: 0, width: 700, height: 500 });

  const page = `data:text/html,<!doctype html><html><body>
    <label for="cb"><input type="checkbox" id="cb"> check me</label>
    <input id="field">
    <script>
      window.__events = [];
      for (const t of ['click', 'input', 'change']) {
        document.addEventListener(t, (e) => {
          window.__events.push({ t, trusted: e.isTrusted, target: e.target.id || e.target.tagName });
        }, true);
      }
    <\/script></body></html>`;
  await view.webContents.loadURL(page);
  await new Promise((r) => setTimeout(r, 200));

  // 1. CDP input events (what a real user produces; what Playwright sends).
  await view.webContents.debugger.attach();
  const rect = JSON.parse(await view.webContents.executeJavaScript(
    "JSON.stringify(document.querySelector('#cb').getBoundingClientRect())"));
  await view.webContents.debugger.sendCommand('Input.dispatchMouseEvent', {
    type: 'mousePressed', x: rect.x + 5, y: rect.y + 5, button: 'left', clickCount: 1 });
  await view.webContents.debugger.sendCommand('Input.dispatchMouseEvent', {
    type: 'mouseReleased', x: rect.x + 5, y: rect.y + 5, button: 'left', clickCount: 1 });

  // 2. Keyboard input into a field (real typing path).
  const frect = JSON.parse(await view.webContents.executeJavaScript(
    "JSON.stringify(document.querySelector('#field').getBoundingClientRect())"));
  await view.webContents.debugger.sendCommand('Input.dispatchMouseEvent', {
    type: 'mousePressed', x: frect.x + 40, y: frect.y + 5, button: 'left', clickCount: 1 });
  await view.webContents.debugger.sendCommand('Input.dispatchMouseEvent', {
    type: 'mouseReleased', x: frect.x + 40, y: frect.y + 5, button: 'left', clickCount: 1 });
  await view.webContents.debugger.sendCommand('Input.insertText', { text: '100' });

  await new Promise((r) => setTimeout(r, 300));
  const ev1 = await view.webContents.executeJavaScript('JSON.stringify(window.__events)');

  // 3. Synthetic page-script events (what a hostile/buggy page produces).
  await view.webContents.executeJavaScript(
    "document.querySelector('#cb').click(); 'ok'");           // el.click()
  await view.webContents.executeJavaScript(
    "document.querySelector('#cb').dispatchEvent(new MouseEvent('click', {bubbles:true})); 'ok'");
  await new Promise((r) => setTimeout(r, 200));
  const ev2 = await view.webContents.executeJavaScript('JSON.stringify(window.__events)');

  const real = JSON.parse(ev1);
  const after = JSON.parse(ev2);
  const realClicks = real.filter((e) => e.t === 'click');
  const realInput = real.filter((e) => e.t === 'input');
  const synthClicks = after.slice(real.length).filter((e) => e.t === 'click');

  check('S5a: CDP/real clicks are isTrusted=true',
    realClicks.length >= 2 && realClicks.every((e) => e.trusted),
    JSON.stringify(realClicks));
  check('S5b: real typing produces trusted input events',
    realInput.length > 0 && realInput.every((e) => e.trusted),
    JSON.stringify(realInput));
  check('S5c: el.click() and dispatchEvent produce isTrusted=false',
    synthClicks.length === 2 && synthClicks.every((e) => !e.trusted),
    JSON.stringify(synthClicks));

  // 4. Label→input activation: does a real click on a <label> forward a
  //    TRUSTED click to the input? (O-6: would MR-12 lose a real action?)
  const labelPage = `data:text/html,<label id="lb"><input type="checkbox" id="c2"> text</label>
    <script>window.__l = [];
    for (const t of ['click']) document.addEventListener(t, (e) =>
      window.__l.push({ id: e.target.id, trusted: e.isTrusted }), true);
    document.getElementById('c2').addEventListener('click', () =>
      window.__l.push({ id: 'DIRECT-c2', trusted: event.isTrusted }));<\/script>`;
  await view.webContents.loadURL(labelPage);
  await new Promise((r) => setTimeout(r, 200));
  const lr = JSON.parse(await view.webContents.executeJavaScript(
    "JSON.stringify(document.querySelector('#lb').getBoundingClientRect())"));
  await view.webContents.debugger.sendCommand('Input.dispatchMouseEvent', {
    type: 'mousePressed', x: lr.x + 10, y: lr.y + 10, button: 'left', clickCount: 1 });
  await view.webContents.debugger.sendCommand('Input.dispatchMouseEvent', {
    type: 'mouseReleased', x: lr.x + 10, y: lr.y + 10, button: 'left', clickCount: 1 });
  await new Promise((r) => setTimeout(r, 300));
  const labelEvents = JSON.parse(await view.webContents.executeJavaScript('JSON.stringify(window.__l)'));
  const checked = await view.webContents.executeJavaScript('document.getElementById("c2").checked');
  const direct = labelEvents.filter((e) => e.id === 'DIRECT-c2');
  const trustedOnly = labelEvents.every((e) => e.trusted);
  // The label forwarded activation: the input fired and ended checked, and
  // every event it saw was trusted (O-6: MR-12 loses nothing here).
  check('S5d: label→input activation is trusted and toggles the box (MR-12 safe)',
    checked === true && direct.length > 0 && trustedOnly,
    JSON.stringify(labelEvents) + ' checked=' + checked);

  const allPass = results.every((x) => x.ok);
  console.log(allPass ? 'S5-ALL-PASS' : 'S5-FAILURES');
  app.exit(allPass ? 0 : 1);
}).catch((e) => { console.error('S5-ERROR', e); app.exit(1); });
setTimeout(() => { console.log('S5-WATCHDOG'); app.exit(2); }, 40000);
