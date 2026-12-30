// src/main/services.ts — composition root (phases 3-6). Builds the
// MirrorRouter, LatencyWindow, Fill, CashoutService, AutoCashoutWorker
// registry and BetanoTrigger, and patches them into PaneManager's hooks so
// channel handlers stay thin (channels.ts).

import type { WebContentsView } from 'electron';
import type { ConfigStore } from './configStore';
import type { Logger } from './logger';
import type { PaneManager, Pane } from './paneManager';
import type { CredentialStore } from './credentialStore';
import { MirrorRouter, LatencyWindow, uiFlashTo, type PaneRef } from './mirrorRouter';
import { CashoutService, type CashStatus } from './cashoutService';
import { AutoCashoutWorker } from './autoCashoutWorker';
import { BetanoTrigger } from './betanoTrigger';
import { EV_CHANNELS, ok, type Result } from '../shared/ipc';
import { ROUTES } from './paneManager';

export interface ServiceHost {
  panes: PaneManager;
  creds: CredentialStore;
  log: Logger;
  cfg: ConfigStore;
  dryRun: boolean;
  getShellViews(): { top: WebContentsView; bottom: WebContentsView; drawer: WebContentsView };
  /** UI-5: main-side native confirm (default Cancel). */
  confirm(title: string, message: string, detail?: string): Promise<boolean>;
  notify(title: string, body: string): void;
  /** Armed-state setters (DK-8/DK-9 live in main.ts). */
  setArmedAutocash(list: { label: string; mode: string; at: number; targetProfit: number }[]): void;
  setArmedGoal(on: boolean): void;
  mockBase?: string;
}

export interface Services {
  cash: CashoutService;
  trigger: BetanoTrigger;
  workers: Map<string, AutoCashoutWorker>;
  syncWorker(label: string): void;
}

export function registerServices(host: ServiceHost): Services {
  const { panes, cfg, log } = host;
  const shellViews = host.getShellViews();
  const views = [shellViews.top, shellViews.bottom, shellViews.drawer];
  const ui = views
    .map((v) => ({ send: (ch: string, payload: unknown): void => { v.webContents.send(ch, payload); } }));

  // ---- cash-status emitter (UI-11, AU-5) --------------------------------------
  const emitCash = (status: CashStatus): void => {
    for (const v of ui) v.send(EV_CHANNELS.cashStatus, status);
  };

  // ---- CashoutService (phase 5) ------------------------------------------------
  const cash = new CashoutService(panes, log, cfg, {
    dryRun: host.dryRun,
    mockBase: host.mockBase,
    notify: host.notify,
  }, emitCash);

  // ---- auto cash-out worker registry (phase 6, AU-1) ---------------------------
  const workers = new Map<string, AutoCashoutWorker>();
  const cashOutOneFor = async (label: string, betId: string): Promise<string> => {
    const p = panes.byLabel(label);
    if (!p) throw new Error(`no pane ${label}`);
    return cash.cashOutOne(p, betId);
  };
  const syncArmed = (): void => {
    const list = [...workers.entries()]
      .filter(([, w]) => w.isRunning)
      .map(([workerLabel]) => {
        const c = cfg.get().autoCashout[workerLabel];
        return { label: workerLabel, mode: c?.mode ?? '%', at: c?.at ?? 0, targetProfit: c?.targetProfit ?? 0 };
      });
    host.setArmedAutocash(list);
  };
  const syncWorker = (label: string): void => {
    const entry = cfg.get().autoCashout[label];
    let w = workers.get(label);
    if (!w) {
      w = new AutoCashoutWorker(label, panes, cfg, log,
        { mockBase: host.mockBase, dryRun: host.dryRun, notify: host.notify },
        emitCash, cashOutOneFor, syncArmed);
      workers.set(label, w);
    }
    if (entry?.enabled) w.start();
    else w.stop();
    syncArmed();
  };

  // ---- BetanoTrigger (phase 6) ----------------------------------------------------
  const trigger = new BetanoTrigger(panes, cfg, log, views, {
    notify: host.notify,
    onArmedChange: syncArmed,
    armedBanner: (): void => { /* the armed event is emitted via setArmedGoal */ },
  });
  host.setArmedGoal(false); // BT-6: disarmed at every launch

  // ---- MirrorRouter + LatencyWindow (phase 3) --------------------------------------
  const latency = new LatencyWindow();
  const mirror = new MirrorRouter({
    settings: (): { mirrorClicks: boolean; mirrorStake: boolean; syncScroll: boolean } => ({
      mirrorClicks: cfg.get().mirrorClicks,
      mirrorStake: cfg.get().mirrorStake,
      syncScroll: cfg.get().syncScroll,
    }),
    panes: (): PaneRef[] => panes.list().map((p) => ({
      label: p.label,
      group: p.group,
      send: (ch: string, payload: unknown): void => { p.view.webContents.send(ch, payload); },
    })),
    log: (m: string): void => { log.log(m); },
    uiFlash: uiFlashTo(views),
    latencySample: (ms: number): void => { latency.push(ms); },
  });

  // ---- Fill (phase 4, LF-4..LF-9) ----------------------------------------------------
  const fillLogin = async (label: string): Promise<{ result: 'ok' | 'no-form' }> => {
    const p = panes.byLabel(label);
    if (!p) throw new Error(`no pane ${label}`); // LF-4
    const onSporty = p.url.includes('sportybet.com')
      || (host.mockBase ? p.url.startsWith(host.mockBase) : false); // TP-4 mock
    if (!onSporty) throw new Error('panel is not on sportybet.com'); // LF-4
    const credsFor = host.creds.getForFill(label);
    if (!credsFor) throw new Error(`no account saved for pane ${label}`); // LF-4
    if (!p.rpc) throw new Error('panel script not active');
    let result = await p.rpc.call<'ok' | 'no-form'>('login.fill',
      { phone: credsFor.phone, pass: credsFor.pass }); // SEC-9: values only
    if (result === 'no-form') {
      // LF-5: one retry; LF-9: wait for did-finish-load (10 s), never a sleep.
      await navigateAndWait(p, ROUTES.account);
      result = await p.rpc.call<'ok' | 'no-form'>('login.fill',
        { phone: credsFor.phone, pass: credsFor.pass });
    }
    log.log(`[login] panel ${label}: ${result}`); // no credential values (LG-5)
    return { result };
  };

  // ---- Patch the PaneManager deps (phase-1 stubs -> real services) ----------------
  const d = panes as unknown as {
    d: {
      fillLogin: typeof fillLogin;
      cashOutAll: (label: string | undefined) => Promise<Result<{ msg: string; err: string }>>;
      betsList: (label: string | undefined) => Promise<Result<{ bets: unknown[]; disabled?: boolean; err?: string }>>;
      mirror?: MirrorRouter;
      latency?: LatencyWindow;
      onBetanoGoal?: (msg: { total?: number; from?: number }, label: string) => void;
      onBetanoLoaded?: (label: string) => void;
      onArmedChange(): void;
    };
  };
  d.d.fillLogin = fillLogin;
  d.d.cashOutAll = async (label): Promise<Result<{ msg: string; err: string }>> =>
    ok(await cash.cashOutAll(label));
  d.d.betsList = async (label): Promise<Result<{ bets: unknown[]; disabled?: boolean; err?: string }>> =>
    ok(await cash.betsList(label));
  d.d.mirror = mirror;
  d.d.latency = latency;
  d.d.onBetanoGoal = (msg, lbl): void => { void trigger.onGoal(msg, lbl); };
  d.d.onBetanoLoaded = (lbl): void => { trigger.onBetanoLoaded(lbl); };
  d.d.onArmedChange = syncArmed;

  // AU-11: workers start OFF after restart — ConfigStore forces enabled:false
  // on load, so nothing to auto-start here. syncWorker runs on autocash:set.

  return { cash, trigger, workers, syncWorker };
}

/** LF-9: navigate and wait for did-finish-load (10 s cap), not a fixed sleep. */
function navigateAndWait(p: Pane, url: string): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (): void => {
      if (settled) return;
      settled = true;
      resolve();
    };
    p.view.webContents.once('did-finish-load', done);
    setTimeout(done, 10000);
    void p.view.webContents.loadURL(url).catch(done);
  });
}
