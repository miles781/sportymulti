// src/main/main.ts — application entry (EL-1..EL-3, EL-29, EL-30, SEC-10,
// SEC-11, UI-9, PM-12, PM-14, DK-1, DK-3, DK-8, DK-9, ST-4, ST-9, UI-10).
//
// Boot order: logger -> single-instance check -> config -> window -> shell
// views -> PaneManager restore (main-driven, PM-12) -> menu.

import {
  app, BaseWindow, Menu, nativeImage, nativeTheme, protocol, session,
  WebContentsView, dialog, Notification,
  type Rectangle,
} from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { Logger, installProcessHandlers } from './logger';
import { ConfigStore } from './configStore';
import { IpcRouter } from './ipcRouter';
import { PaneManager } from './paneManager';
import { LayoutService } from './layoutService';
import { CredentialStore } from './credentialStore';
import { registerShellChannels } from './channels';
import { registerServices } from './services';
import { EV_CHANNELS } from '../shared/ipc';
import { normalizeURL, isLoadableURL } from '../shared/pure/urlpolicy';
import { safeUrl } from '../shared/pure/redact';

export const APP_VERSION = '4.0.0-alpha.1'; // BLD-9: first release 4.0.0

// SM_TEST (TP-4): non-packaged test mode maps the betting hosts to the mock.
export const isTestMode = (): boolean => !app.isPackaged && process.env.SM_TEST === '1';
export const DRY_RUN = process.env.SM_DRY_RUN === '1'; // CO-15

// QUIC/HTTP3 can stall loads on flaky networks (log noise: "quic_connection.cc ... Fails to find on path
// connection IDs"). Diagnostic switch; see docs/LOADING-DIAGNOSIS.md.
if (process.env.SM_NO_QUIC === '1') app.commandLine.appendSwitch('disable-quic');

let log: Logger;
let cfg: ConfigStore;
let panes: PaneManager;
let layout: LayoutService;
let creds: CredentialStore;
let router: IpcRouter;
let mainWindow: BaseWindow | null = null;
let shellTop: WebContentsView;
let shellBottom: WebContentsView;
let shellDrawer: WebContentsView;

// ---- armed banner + quit guard (DK-8, DK-9, UI-7, UI-10) -------------------

let armedState = { autocash: [] as { label: string; mode: string; at: number; targetProfit: number }[], goal: false };

export function anyArmed(): boolean {
  return armedState.goal || armedState.autocash.length > 0;
}

export function setArmedAutocash(list: typeof armedState.autocash): void {
  armedState = { ...armedState, autocash: list };
  applyArmedUi();
}

export function setArmedGoal(on: boolean): void {
  armedState = { ...armedState, goal: on };
  applyArmedUi();
}

function applyArmedUi(): void {
  if (!mainWindow) return;
  const armed = anyArmed();
  // DK-9: title suffix + taskbar overlay.
  const base = 'Sporty Multiview';
  mainWindow.setTitle(armed ? `${base} — ARMED` : base);
  try {
    // A 1x1 transparent overlay clears; a colored dot marks armed.
    mainWindow.setOverlayIcon(
      armed && fs.existsSync(path.join(app.getAppPath(), 'assets', 'armed.png'))
        ? nativeImage.createFromPath(path.join(app.getAppPath(), 'assets', 'armed.png'))
        : null,
      armed ? 'Automation armed' : '',
    );
  } catch {
    /* overlay icon is best-effort (not on all platforms) */
  }
  for (const v of [shellTop, shellBottom]) {
    v?.webContents.send(EV_CHANNELS.armed, {
      autocash: armedState.autocash, goal: armedState.goal,
    });
  }
}

// ---- notifications (UI-10) --------------------------------------------------

export function notify(title: string, body: string): void {
  try {
    if (!Notification.isSupported()) return;
    if (cfg && (cfg.get() as { notifications?: boolean }).notifications === false) return;
    const n = new Notification({ title, body });
    n.show();
  } catch { /* best-effort */ }
}

// ---- security hardening (SEC-6, SEC-10, SEC-11, EL-22) ----------------------

function installSecurityGuards(): void {
  // EL-22: refuse to run with a remote debugging port or inspector.
  // Test tooling (Playwright) needs the debug port; packaged builds never get it.
  const testToolingOk = !app.isPackaged && process.env.SM_TEST === '1' && process.env.SM_ALLOW_CDP === '1';
  for (const arg of testToolingOk ? [] : process.argv) {
    if (arg.startsWith('--remote-debugging-port')
      || arg.startsWith('--inspect') || arg.startsWith('--inspect-brk')) {
      // Electron may have already parsed these; the fuse blocks most. Log + exit.
       
      console.error('Refusing to start: remote debugging is not allowed in this app.');
      app.exit(10);
    }
  }

  app.on('web-contents-created', (_e, wc) => {
    // SEC-11: no webview tag, no window.open escapes.
    wc.on('will-attach-webview', (ev) => ev.preventDefault());
    wc.setWindowOpenHandler((details) => {
      const url = normalizeURL(details.url);
      if (wc === shellTop?.webContents || wc === shellBottom?.webContents
        || wc === shellDrawer?.webContents) {
        // Shell views never open windows (SEC-11).
        return { action: 'deny' };
      }
      // NV-7: panes load in the same pane if the URL passes the policy.
      if (isLoadableURL(details.url)) {
        panes.loadUrlIn(wc, url);
      } else {
        log.log(`blocked window.open to ${safeUrl(details.url)}`);
      }
      return { action: 'deny' };
    });
    // SEC-6: deny every permission request from any webContents.
    wc.session.setPermissionRequestHandler((_c, _p, cb) => cb(false));
    // SEC-11: shell views never navigate away from app://shell.
    wc.on('will-navigate', (ev, url) => {
      if ((wc === shellTop?.webContents || wc === shellBottom?.webContents
        || wc === shellDrawer?.webContents) && !url.startsWith('app://shell/')) {
        ev.preventDefault();
      }
    });
  });
}

// ---- app:// protocol (EL-2, SEC-2) ------------------------------------------

function registerAppProtocol(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ]);
}

function handleAppProtocol(): void {
  // dist layout: dist/main/main.js -> shell base is <root>/dist/shell.
  const shellBase = path.join(__dirname, '..', 'shell');
  const handler = (request: globalThis.Request): globalThis.Response => {
    const url = new URL(request.url);
    const rel = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    const target = path.normalize(path.join(shellBase, rel));
    if (!target.startsWith(shellBase)) {
      return new Response('forbidden', { status: 403 });
    }
    if (!fs.existsSync(target)) {
      return new Response('not found', { status: 404 });
    }
    const mime = target.endsWith('.html') ? 'text/html; charset=utf-8'
      : target.endsWith('.css') ? 'text/css'
      : target.endsWith('.js') ? 'text/javascript'
      : target.endsWith('.svg') ? 'image/svg+xml'
      : target.endsWith('.png') ? 'image/png'
      : 'application/octet-stream';
    const body = fs.readFileSync(target);
    return new Response(body, {
      headers: {
        'content-type': mime,
        // SEC-2 CSP: no inline script, no remote anything.
        'content-security-policy':
          "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'",
      },
    });
  };
  protocol.handle('app', handler);
  // The shell views use their own session (SS-5); register there too.
  session.fromPartition('smb-shell').protocol.handle('app', handler);
}

// ---- shell views (EL-1, EL-3, SEC-2, DK-2, DK-4) ----------------------------

function shellWebPrefs(): Electron.WebPreferences {
  return {
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    webSecurity: true,
    allowRunningInsecureContent: false,
    webviewTag: false,
    // Exposes window.smb to the top bar / status bar / drawer. Without this
    // the shell UI scripts throw on first use and every control is dead.
    preload: path.join(app.getAppPath(), 'dist', 'preload', 'shell', 'shell.js'),
    devTools: process.env.SM_DEVTOOLS === '1', // ST-4 / EL-25
    // NOTE: protocol.handle registers on the default session only. Register
    // the handler on THIS session too, or app:// URLs fail with ERR_FAILED.
    partition: 'smb-shell', // non-persistent (SS-5); only app:// is loadable
    session: undefined, // resolved below
  };
}

// ---- window state (DK-1) -----------------------------------------------------

const WINDOW_DEFAULT: Rectangle = { x: 80, y: 60, width: 1360, height: 860 }; // PM-14

async function savedRectOnScreen(rect: WindowRectLike): Promise<Rectangle | null> {
  if (!Number.isFinite(rect.width) || !Number.isFinite(rect.height)) return null;
  const { screen } = await import('electron');
  const displays = screen.getAllDisplays();
  const x = rect.x ?? WINDOW_DEFAULT.x;
  const y = rect.y ?? WINDOW_DEFAULT.y;
  const visible = displays.some((d) => {
    const b = d.bounds;
    return x >= b.x && y >= b.y
      && x + rect.width <= b.x + b.width + 40
      && y + rect.height <= b.y + b.height + 40;
  });
  if (!visible) return null; // DK-1: off every display -> ignore
  return { x, y, width: rect.width, height: rect.height };
}

interface WindowRectLike { x?: number; y?: number; width: number; height: number }

// ---- main -------------------------------------------------------------------

// ---- drawer (DK-4, DK-5) ------------------------------------------------------

type DrawerTab = 'set' | 'bets' | 'logs';
let drawerLoaded = false;

async function openDrawer(tab: DrawerTab): Promise<void> {
  if (!mainWindow) return;
  if (!drawerLoaded) {
    drawerLoaded = true;
    await shellDrawer.webContents.loadURL('app://shell/drawer/index.html');
  }
  layout.setDrawerOpen(true);
  // Re-adding moves the view to the top of the stack: above every pane (DK-4).
  mainWindow.contentView.addChildView(shellDrawer);
  shellDrawer.webContents.focus();
  shellDrawer.webContents.send('smb:ui:openDrawer', tab);
}

function closeDrawer(): void {
  layout.setDrawerOpen(false);
  shellTop.webContents.focus(); // DK-5: focus returns to the shell
}

const singleInstance = app.requestSingleInstanceLock(); // EL-29
if (!singleInstance) {
  // Another copy (possibly a hidden zombie from an earlier crash) holds the lock.
  console.error('Sporty Multiview is already running (or a stale process holds the lock). Close it in Task Manager and retry.');
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(main_).catch((e: unknown) => {
    // Never fail silently: write the reason to disk and tell the user.
    const msg = e instanceof Error ? (e.stack ?? e.message) : String(e);
    try { log?.log(`FATAL startup error: ${msg}`); } catch { /* logger not ready */ }
    try {
      fs.mkdirSync(app.getPath('userData'), { recursive: true });
      fs.appendFileSync(path.join(app.getPath('userData'), 'startup-error.txt'), `${new Date().toISOString()} ${msg}\n`);
    } catch { /* best effort */ }
    dialog.showErrorBox('Sporty Multiview failed to start', msg.slice(0, 1500));
    app.exit(1);
  });
}

async function main_(): Promise<void> {
  // Data dir (5.1): SM_USER_DATA else userData. setPath BEFORE anything
  // touches userData, so persist: partitions land under the same root.
  const dataDir = process.env.SM_USER_DATA || app.getPath('userData');
  try { app.setPath('userData', dataDir); } catch { /* read-only fallback */ }
  log = new Logger(path.join(dataDir, 'logs'));
  log.start();
  installProcessHandlers(log); // LG-6 / EL-30
  log.log(`startup ${APP_VERSION} electron ${process.versions.electron} chrome ${process.versions.chrome} node ${process.versions.node}`);

  installSecurityGuards();
  handleAppProtocol();

  nativeTheme.themeSource = 'dark'; // PM-14

  cfg = new ConfigStore(dataDir);
  cfg.load();
  const note = cfg.corruptNotice;
  if (note) {
    // CFG-3: tell the user. A toast arrives with the UI; log it now.
    log.log(note);
  }

  creds = new CredentialStore(cfg, dataDir); // CFG-4 via safeStorage
  if (!creds.encryptionAvailable()) {
    log.log('safeStorage unavailable: credentials will not be saved (CFG-4)');
  }

  router = new IpcRouter();

  // Window (EL-1, PM-14, DK-1).
  const saved = cfg.get().window;
  const rect = (saved && (await savedRectOnScreen(saved))) || WINDOW_DEFAULT;
  mainWindow = new BaseWindow({
    x: rect.x, y: rect.y, width: rect.width, height: rect.height,
    minWidth: 980, minHeight: 600,
    title: 'Sporty Multiview',
    autoHideMenuBar: false,
    show: false,
  });
  if (saved?.maximized) mainWindow.maximize();
  mainWindow.show();

  // Track geometry (DK-1, debounced 500 ms).
  let geoTimer: NodeJS.Timeout | null = null;
  const saveGeometry = (): void => {
    if (geoTimer) clearTimeout(geoTimer);
    geoTimer = setTimeout(() => {
      if (!mainWindow) return;
      const b = mainWindow.getBounds();
      cfg.setWindow({ x: b.x, y: b.y, width: b.width, height: b.height, maximized: mainWindow.isMaximized() });
    }, 500);
  };
  mainWindow.on('resize', saveGeometry);
  mainWindow.on('move', saveGeometry);
  mainWindow.on('maximize', saveGeometry);
  mainWindow.on('unmaximize', saveGeometry);

  // Shell views: chrome-top, status-bottom, drawer (AD-2, DK-4).
  shellTop = new WebContentsView({ webPreferences: shellWebPrefs() });
  shellBottom = new WebContentsView({ webPreferences: shellWebPrefs() });
  shellDrawer = new WebContentsView({ webPreferences: shellWebPrefs() });
  mainWindow.contentView.addChildView(shellTop);
  mainWindow.contentView.addChildView(shellBottom);
  mainWindow.contentView.addChildView(shellDrawer);
  router.registerShell(shellTop.webContents);
  router.registerShell(shellBottom.webContents);
  router.registerShell(shellDrawer.webContents);
  // Shell pages are loaded AFTER registerShellChannels below: they invoke
  // smb:* handlers on load, and an unregistered handler kills the whole UI.

  // PaneManager + LayoutService (phases 2-3 wire the rest).
  layout = new LayoutService(mainWindow, shellTop, shellBottom, shellDrawer, cfg, () => log);
  panes = new PaneManager({
    win: mainWindow, cfg, log, router, layout, creds,
    onArmedChange: () => { /* services.ts replaces this */ },
    testMode: isTestMode(),
    preloadPath: path.join(app.getAppPath(), 'dist', 'preload', 'pane', 'pane.js'),
    // Services replace fillLogin / cashOutAll / betsList right below.
    fillLogin: async (label) => { void label; return { result: 'no-form' }; },
    cashOutAll: async () => ({ ok: false as const, error: { code: 'error' as const, message: 'cash-out not wired yet' } }),
    betsList: async () => ({ ok: true as const, data: { bets: [] } }),
  });
  layout.setPaneManager(panes);

  const mockBase = isTestMode() ? (process.env.SM_MOCK_PORT ? `http://127.0.0.1:${process.env.SM_MOCK_PORT}` : '') : '';
  if (mockBase) panes.setMockBase(mockBase); // TP-4: host mapping for test mode
  const services = registerServices({
    panes, creds, log, cfg, dryRun: DRY_RUN, getShellViews,
    mockBase: mockBase || undefined,
    confirm: async (title, message, detail) => {
      if (!mainWindow) throw new Error('no main window');
      const r = await dialog.showMessageBox(mainWindow, {
        type: 'warning', title, message, detail,
        buttons: ['Cancel', 'OK'], defaultId: 0, cancelId: 0,
      });
      return r.response === 1;
    },
    notify,
    setArmedAutocash,
    setArmedGoal,
  });

  registerShellChannels({ router, cfg, log, panes, layout, creds, getShellViews, app: {
    version: APP_VERSION, dataDir, dryRun: DRY_RUN,
  }, services, drawer: { open: openDrawer, close: closeDrawer } });

  // Test tooling attaches over CDP and stalls on a never-navigated target:
  // load the (hidden) drawer up front in that mode only.
  if (!app.isPackaged && process.env.SM_ALLOW_CDP === '1') {
    drawerLoaded = true;
    await shellDrawer.webContents.loadURL('app://shell/drawer/index.html');
  }
  // Now that every smb:* handler exists, load the shell UIs.
  await shellTop.webContents.loadURL('app://shell/chrome-top/index.html');
  await shellBottom.webContents.loadURL('app://shell/status-bottom/index.html');
  // Drawer loads its page on first open (drawer view stays hidden until then).

  // Menu with accelerators (DK-3).
  installMenu();

  // PM-12: main-driven startup restore — NOT the renderer.
  try {
  const wanted = cfg.get().paneCount > 0 ? cfg.get().paneCount : 5;
  const restoreT0 = Date.now();
    await panes.setCount(wanted, { save: true });
    log.log(`startup restore: opened ${panes.sportyCount()} panes in ${Date.now() - restoreT0}ms`);
} catch (e) {
  } catch (e) {
    log.log(`startup restore failed: ${String(e)}`);
    for (const v of [shellTop, shellBottom]) {
      v.webContents.send(EV_CHANNELS.appError, { fatal: false, message: `Pane restore failed: ${String(e)}` });
    }
  }
  // TP-4: in-process integration driver (SM_TEST=1 only).
  if (isTestMode() && mockBase && process.env.SM_TEST_NO_DRIVER !== '1') {
    const credsOk = creds.encryptionAvailable();
    if (credsOk) { try { creds.save('P2', '08012345678', 'secret'); } catch { /* ok */ } }
    void import('./testDriver').then((m) => {
      m.runTestScenarios(panes, cfg, dataDir, mockBase, {
        top: shellTop, drawer: shellDrawer, isDrawerOpen: () => layout.isDrawerOpen(),
      }).catch((e) => log.log('testDriver: ' + String(e)));
    });
  }

  // TG-2: first pane becomes the target if none set.
  if (!panes.getTarget()) {
    const first = panes.sportyLabels()[0];
    if (first) panes.setTarget(first);
  }
  if (note) {
    shellTop.webContents.send(EV_CHANNELS.toast, { level: 'error', text: note });
  }
  if (!creds.encryptionAvailable()) {
    shellTop.webContents.send(EV_CHANNELS.toast, {
      level: 'error',
      text: 'Credential encryption is unavailable on this system. Accounts cannot be saved.',
    });
  }

  // Global crash surfaces (EL-30, LG-6).
  app.on('child-process-gone', (_e, details) => {
    log.log(`child-process-gone: ${details.type} ${details.reason} exit=${details.exitCode}`);
  });
  app.on('render-process-gone', (_e, wc, details) => {
    log.log(`render-process-gone: ${details.reason} exit=${details.exitCode} url=${safeUrl(wc.getURL())}`);
    if (wc === shellTop.webContents || wc === shellBottom.webContents) {
      // UI-9: shell crash -> error panel via the other view + re-create.
      try {
        wc.reload();
        log.log('shell view reloaded after crash');
      } catch { /* ignore */ }
    }
  });

  // DK-8: quit guard while armed.
  mainWindow.on('close', (ev) => {
    if (!anyArmed()) return;
    // Confirm on first request; if confirmed, clear the guard and close.
    if ((mainWindow as BaseWindow & { __quitConfirmed?: boolean }).__quitConfirmed) return;
    ev.preventDefault();
    const win_ = mainWindow;
    const choice = win_ ? dialog.showMessageBoxSync(win_, {
      type: 'warning',
      title: 'Automation is armed',
      message: 'Auto cash-out / Goal trigger will stop.',
      detail: 'Quitting stops all armed automation immediately.',
      buttons: ['Cancel', 'Quit'],
      defaultId: 0,
      cancelId: 0,
      }) : 1;
    if (choice === 1 && win_) {
      (win_ as BaseWindow & { __quitConfirmed?: boolean }).__quitConfirmed = true;
      panes.disarmAll();
      win_.close();
    }
  });
}

function getShellViews(): { top: WebContentsView; bottom: WebContentsView; drawer: WebContentsView } {
  return { top: shellTop, bottom: shellBottom, drawer: shellDrawer };
}

// ---- menu (DK-3) -------------------------------------------------------------

function installMenu(): void {
  const isMac = process.platform === 'darwin';
  const menu = Menu.buildFromTemplate([
    ...(isMac ? [{ role: 'appMenu' as const }] : []),
    {
      label: 'View',
      submenu: [
        {
          label: 'Reload all', accelerator: 'Ctrl+R',
          click: () => { void safeRun(() => panes.reloadAll()); },
        },
        {
          label: 'Fresh webview', accelerator: 'Ctrl+Shift+R',
          click: () => { void safeRun(() => panes.freshAll()); },
        },
        { type: 'separator' },
        {
          label: 'Focus URL', accelerator: 'Ctrl+L',
          click: () => {
            shellTop.webContents.focus();
            // Focus lands in the shell UI's own code (no page JS is built here).
            shellTop.webContents.send('smb:ui:focusUrl');
          },
        },
        {
          label: 'Logs', accelerator: 'Ctrl+Shift+L',
          click: () => { void safeRun(() => openDrawer('logs')); },
        },
        {
          label: 'Settings', accelerator: 'Ctrl+,',
          click: () => { void safeRun(() => openDrawer('set')); },
        },
        { type: 'separator' },
        { label: 'Quit', accelerator: 'Ctrl+Q', click: () => { app.quit(); } },
      ],
    },
    {
      label: 'Panes',
      submenu: [1, 2, 3, 4, 5].map((n) => ({
        label: `Target pane #${n}`, accelerator: `Ctrl+${n}`,
        click: () => { void safeRun(() => panes.setTarget(`P${n}`)); },
      })),
    },
    {
      label: 'Automation',
      submenu: [
        {
          label: 'Fill login', accelerator: 'F8',
          click: () => { void safeRun(() => panes.fillHotkey()); },
        },
        {
          label: 'Disarm all', accelerator: 'Ctrl+Shift+D',
          click: () => { void safeRun(() => panes.disarmAll()); },
        },
      ],
    },
    { role: 'editMenu' },
  ]);
  Menu.setApplicationMenu(menu);
}

async function safeRun(fn: () => unknown): Promise<void> {
  try { await fn(); } catch (e) { log.log(`menu action failed: ${String(e)}`); }
}

// EL-37: strip Electron/app tokens from the session user agent.
app.whenReady().then(() => {
  try {
    const ua = session.defaultSession.getUserAgent()
      .replace(/\sElectron\/[\d.]+/g, '').replace(/\sSporty Multiview\/[\d.]+/g, '');
    session.defaultSession.setUserAgent(ua);
  } catch { /* best-effort */ }
});

registerAppProtocol();

app.on('window-all-closed', () => {
  app.quit();
});
