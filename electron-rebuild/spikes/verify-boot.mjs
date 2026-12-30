// Phase 0 / general: verify Electron boots a real BaseWindow + WebContentsView under Xvfb.
// Run: DISPLAY=:99 npx electron spikes/verify-boot.mjs --no-sandbox
import { app, BaseWindow, WebContentsView } from 'electron';

app.commandLine.appendSwitch('no-sandbox');

app.whenReady().then(() => {
  const win = new BaseWindow({ width: 800, height: 600, show: false });
  const view = new WebContentsView({
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  win.contentView.addChildView(view);
  view.setBounds({ x: 0, y: 0, width: 800, height: 600 });

  // Electron 33 capability probe (TRD assumptions A-1, A-5).
  const caps = {
    baseWindow: typeof BaseWindow === 'function',
    webContentsView: typeof WebContentsView === 'function',
  };

  view.webContents.once('did-finish-load', () => {
    view.webContents
      .executeJavaScript(
        "typeof require === 'function' ? 'nodeIntegration-LEAK' : 'sandbox-ok'",
      )
      .then((r) => {
        console.log('BOOT-OK', JSON.stringify(caps), 'sandboxProbe:', r,
          'chromium', process.versions.chrome, 'electron', process.versions.electron,
          'node', process.versions.node);
        app.exit(0);
      })
      .catch((e) => {
        console.log('BOOT-FAIL', e.message);
        app.exit(1);
      });
  });
  view.webContents.loadURL('data:text/plain,ok');
  setTimeout(() => {
    console.log('BOOT-TIMEOUT');
    app.exit(1);
  }, 20000);
});
