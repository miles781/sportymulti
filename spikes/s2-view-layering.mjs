// Spike S-2 (TRD 14 phase 0): view layering — chrome-top, panes, drawer and
// status views inside one BaseWindow, with z-order such that shell UI never
// sits beneath panes (AD-2, DK-4).
// Run: DISPLAY=:99 npx electron spikes/s2-view-layering.mjs --no-sandbox
import { app, BaseWindow, WebContentsView } from 'electron';

app.commandLine.appendSwitch('no-sandbox');
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : ''));
};

app.whenReady().then(async () => {
  const win = new BaseWindow({ width: 1200, height: 800, show: true });
  await new Promise((r) => setTimeout(r, 300));

  const mkView = (name) => {
    const v = new WebContentsView({ webPreferences: {
      sandbox: true, contextIsolation: true, nodeIntegration: false } });
    v.__name = name; // test metadata only
    return v;
  };
  const top = mkView('top');
  const paneArea = mkView('pane-area');
  const bottom = mkView('bottom');
  const drawer = mkView('drawer');
  win.contentView.addChildView(top);
  win.contentView.addChildView(paneArea);
  win.contentView.addChildView(bottom);
  win.contentView.addChildView(drawer);

  const W = 1200, H = 800;
  top.setBounds({ x: 0, y: 0, width: W, height: 100 });
  bottom.setBounds({ x: 0, y: H - 60, width: W, height: 60 });
  paneArea.setBounds({ x: 0, y: 100, width: W, height: H - 160 });
  drawer.setBounds({ x: W - 340, y: 0, width: 340, height: H }); // drawer over panes

  await Promise.all([
    top.webContents.loadURL('data:text/html,<body>top</body>'),
    paneArea.webContents.loadURL('data:text/html,<body>panes</body>'),
    bottom.webContents.loadURL('data:text/html,<body>bottom</body>'),
    drawer.webContents.loadURL('data:text/html,<body>drawer</body>'),
  ]);

  // 1. Bounds: bottom status strip is reserved and panes never overlap it.
  const pb = paneArea.getBounds();
  check('S2a: pane area excludes top bar and bottom strip',
    pb.y === 100 && pb.height === H - 160, JSON.stringify(pb));

  // 2. Z-order: children added later render on top. The drawer (added last)
  //    must be hit-testable over the pane area. Verify via addChildView order
  //    introspection: contentView.children order == z-order.
  const order = win.contentView.children.map((c) => c.__name);
  check('S2b: view z-order puts drawer above panes',
    order.indexOf('drawer') > order.indexOf('pane-area'), JSON.stringify(order));

  // 3. Reorder API exists for the drawer-open/close lifecycle.
  win.contentView.removeChildView(drawer);
  win.contentView.addChildView(drawer); // re-add -> top of stack again
  const order2 = win.contentView.children.map((c) => c.__name);
  check('S2c: drawer can be removed/re-added (open/close lifecycle)',
    order2[order2.length - 1] === 'drawer', JSON.stringify(order2));

  // 4. setBounds on resize keeps panes glued (DK-4): simulate a resize.
  try {
    await win.setBounds({ width: 900, height: 700 });
  } catch {
    win.setSize(900, 700); // BaseWindow fallback API
  }
  await new Promise((r) => setTimeout(r, 200));
  // a LayoutService would re-run on 'resize'; here we just apply new bounds
  paneArea.setBounds({ x: 0, y: 100, width: 900, height: 700 - 160 });
  const nb = paneArea.getBounds();
  check('S2d: relayout after resize', nb.width === 900 && nb.height === 540,
    JSON.stringify(nb));

  const allPass = results.every((x) => x.ok);
  console.log(allPass ? 'S2-ALL-PASS' : 'S2-FAILURES');
  app.exit(allPass ? 0 : 1);
}).catch((e) => { console.error('S2-ERROR', e); app.exit(1); });
setTimeout(() => { console.log('S2-WATCHDOG'); app.exit(2); }, 30000);
