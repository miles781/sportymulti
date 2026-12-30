// Probe from inside a preload: does contextBridge.executeInMainWorld exist?
import { app, BaseWindow, WebContentsView, ipcMain } from 'electron';
import path from 'node:path';
import fs from 'node:fs';

// write findings to a file from main
app.commandLine.appendSwitch('no-sandbox');
app.whenReady().then(async () => {
  const fs = await import('node:fs');
  const win = new BaseWindow({ width: 400, height: 300, show: true });
  const view = new WebContentsView({ webPreferences: {
    sandbox: true, contextIsolation: true, preload: path.resolve('spikes', 'probe-preload.cjs'),
  }});
  win.contentView.addChildView(view);
  const { ipcMain } = await import('electron');
  ipcMain.on('probe-done', (_ev, data) => {
    fs.writeFileSync('/tmp/s1-probe-result.txt', JSON.stringify(data) + '\n');
    app.exit(0);
  });
  view.webContents.on('console-message', (_e, _lvl, msg) => {
    if (String(msg).includes('executeInMainWorld')) {
      fs.appendFileSync('/tmp/s1-probe-result.txt', String(msg) + '\n');
    }
  });
  await view.webContents.loadURL('data:text/plain,x');
  setTimeout(() => { fs.appendFileSync('/tmp/s1-probe-result.txt', 'TIMEOUT\n'); app.exit(1); }, 10000);
});
