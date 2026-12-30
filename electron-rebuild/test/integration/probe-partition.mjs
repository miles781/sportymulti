// Probe: where do persist: partitions live on disk?
import { app, session, BaseWindow, WebContentsView } from 'electron';
app.commandLine.appendSwitch('no-sandbox');
app.whenReady().then(async () => {
  const ses = session.fromPartition('persist:smb-P1');
  const w = new BaseWindow({ width: 200, height: 100, show: false });
  const v = new WebContentsView({ webPreferences: { session: ses } });
  w.contentView.addChildView(v);
  await v.webContents.loadURL('data:text/plain,x').catch(() => {});
  // touch storage so the dir materializes
  await ses.cookies.set({ url: 'http://localhost/', name: 't', value: '1' }).catch(() => {});
  setTimeout(() => {
    console.log('USERDATA:', app.getPath('userData'));
    console.log('PATH:', ses.getPath('userData'));
    app.exit(0);
  }, 1500);
});
