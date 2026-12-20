// src/main/paneManager.ts — pane list, labels, groups, create/close, status,
// sessions, navigation (PM-1..PM-3, PM-8..PM-19, SS-1..SS-3, NV-2..NV-9,
// SEC-1, SEC-5, SEC-6, EL-5..EL-7, EL-17..EL-26, TG-1..TG-6, BT-1..BT-2,
// UI-1, UI-2, PM-12).
//
// One WebContentsView per pane, one persistent partition per label (SS-1).
// Panes are sorted by label on screen (PM-18). Creation rolls back (PM-8).

import {
  session, WebContentsView, type BaseWindow, type WebContents,
} from 'electron';
import type { ConfigStore } from './configStore';
import type { CredentialStore } from './credentialStore';
import type { IpcRouter } from './ipcRouter';
import type { LayoutService } from './layoutService';
import { EV_CHANNELS, type Result, err, ok } from '../shared/ipc';
import { normalizeURL, isLoadableURL } from '../shared/pure/urlpolicy';
import { blocked, blockedURL, BLOCK_PATTERNS, parseAllowList, hostAllowed } from '../shared/pure/blocklist';
import { classifyLoadFailure } from '../shared/pure/loadfail';
import { safeUrl, trunc } from '../shared/pure/redact';
import {
  isPaneClick, isPaneScroll, isPaneStake, isPaneLatency,
  isPaneBetslip, isPaneBetanoGoal, isPaneHello,
} from '../shared/schema';
import { paneRpcFor, type PaneRpc } from './paneRpc';
import type { MirrorRouter, LatencyWindow } from './mirrorRouter';

export type PaneGroup = 'sportybet' | 'betano';
export type PaneLoadState = 'creating' | 'loading' | 'ready' | 'offline' | 'failed' | 'closed';
export type PaneProcState = 'ok' | 'unresponsive' | 'crashed';
export type PaneScriptState = 'inactive' | 'active';
export type PaneAuthState = 'signed-in' | 'signed-out' | 'unknown';

export interface PaneState {
  load: PaneLoadState;
  proc: PaneProcState;
  script: PaneScriptState;
  auth: PaneAuthState;
  error?: string;
}

export interface Pane {
  label: string;
  group: PaneGroup;
  view: WebContentsView;
  url: string;
  returnTo: string;
  state: PaneState;
  crashedRecentlyAt: number;
  autoReloadedOnce: boolean;
  rpc?: PaneRpc;
  helloTimer?: NodeJS.Timeout;
  loadStartedAt?: number;
  scriptHelloAt?: number;
}

export const SPORTY_HOME = 'https://www.sportybet.com/';
export const BETANO_HOME = 'https://www.betano.com/';
export const OPEN_BETS_PAGE = 'https://www.sportybet.com/ng/m/my_accounts/open_bets?from=nav_bar';
export const ROUTES = {
  home: SPORTY_HOME,
  live: 'https://www.sportybet.com/ng/m/sports/live',
  bets: OPEN_BETS_PAGE,
  account: 'https://www.sportybet.com/ng/m/me',
} as const;

/** TP-4: in test mode all betting URLs map to the mock site. */
export function mapTestUrl(url: string, mockBase: string): string {
  if (!mockBase) return url;
  try {
    const u = new URL(url);
    if (u.hostname === 'www.sportybet.com' || u.hostname === 'sportybet.com') {
      return mockBase + (u.pathname === '/' ? '/home' : u.pathname);
    }
    if (u.hostname === 'www.betano.com' || u.hostname === 'betano.com') {
      return mockBase + '/betano';
    }
  } catch { /* fall through */ }
  return url;
}

interface Deps {
  win: BaseWindow;
  cfg: ConfigStore;
  log: { log(msg: string): void };
  router: IpcRouter;
  layout: LayoutService;
  creds: CredentialStore;
  onArmedChange(): void;
  testMode: boolean;
  preloadPath: string; // dist/preload/pane/pane.js
  // Phase hooks — injected by phases 4-6 so this file stays phase-agnostic.
  fillLogin(label: string): Promise<{ result: 'ok' | 'no-form' }>;
  cashOutAll(label: string | undefined): Promise<Result<{ msg: string; err: string }>>;
  betsList(label: string | undefined): Promise<Result<{ bets: unknown[]; disabled?: boolean; err?: string }>>;
  /** phase 3+: mirror routing + latency collection (injected by services). */
  mirror?: MirrorRouter;
  latency?: LatencyWindow;
  onPaneRpcReady?(pane: Pane): void;
  /** phase 6: goal events from the Betano pane (BT-3, BT-4). */
  onBetanoGoal?(msg: { total?: number; from?: number; ts?: number }, label: string): void;
  /** phase 6: a Betano page finished loading — restart the watcher (BT-3). */
  onBetanoLoaded?(label: string): void;
}

export class PaneManager {
  private panes = new Map<string, Pane>();
  private targetLabel = '';
  private mirrorMisses = new Map<string, number>();
  private mockBase = '';
  private countQueue: Promise<void> = Promise.resolve(); // PM-15
  private paneSeq = 0;

  constructor(private d: Deps) {}

  setMockBase(base: string): void {
    this.mockBase = base;
  }

  // ---- lookups ------------------------------------------------------------

  list(): Pane[] {
    return [...this.panes.values()].filter((p) => p.state.load !== 'closed');
  }

  byLabel(label: string): Pane | undefined {
    const p = this.panes.get(label);
    return p && p.state.load !== 'closed' ? p : undefined;
  }

  sportyPanes(): Pane[] {
    return this.list().filter((p) => p.group === 'sportybet');
  }

  betano(): Pane | undefined {
    return this.list().find((p) => p.group === 'betano');
  }

  sportyCount(): number {
    return this.sportyPanes().length;
  }

  sportyLabels(): string[] {
    return this.sportyPanes().map((p) => p.label).sort();
  }

  /** Betano first, then SportyBet panes ordered by label (PM-18, BT-2). */
  orderedLabels(): string[] {
    const labels: string[] = [];
    const b = this.betano();
    if (b) labels.push(b.label);
    for (const p of this.sportyPanes().sort((x, y) => labelRank(x.label) - labelRank(y.label))) {
      labels.push(p.label);
    }
    return labels;
  }

  groups(): Record<string, PaneGroup> {
    const out: Record<string, PaneGroup> = {};
    for (const p of this.list()) out[p.label] = p.group;
    return out;
  }

  // ---- sessions (SS-1, SS-2, SS-3, EL-7) ----------------------------------

  partitionFor(label: string): string {
    return `persist:smb-${label}`;
  }

  sessionFor(label: string): Electron.Session {
    return session.fromPartition(this.partitionFor(label));
  }

  /** SS-2: Clear session clears the partition's storage; the pane stays open. */
  async clearSession(label: string): Promise<void> {
    const p = this.byLabel(label);
    if (!p) throw new Error(`no pane ${label}`);
    const ses = this.sessionFor(label);
    await ses.clearStorageData();
    this.d.log.log(`session cleared for ${label}`);
    p.state.auth = 'unknown';
    this.emitPaneState(p);
    await p.view.webContents.loadURL(this.resolveUrl(ROUTES.home));
  }

  /** Diagnostic: drop transient network state but keep cookies / localStorage (logins). */
  private async resetNetworkState(ses: Electron.Session): Promise<void> {
    if (process.env.SM_FRESH_NET === '1') {
      await ses.closeAllConnections();
      await ses.clearHostResolverCache();
      await ses.clearCache(); // HTTP cache only
      this.d.log.log('SM_FRESH_NET: connections closed, DNS + HTTP cache cleared');
    }
    if (process.env.SM_CLEAR_SW === '1') {
      await ses.clearStorageData({ storages: ['serviceworkers', 'cachestorage'] });
      this.d.log.log('SM_CLEAR_SW: service workers + cache storage cleared');
    }
  }

  // ---- creation / close (PM-1..PM-3, PM-8, PM-13, NV-6, SEC-5) ------------

  private resolveUrl(raw: string): string {
    const u = this.d.testMode ? mapTestUrl(raw, this.mockBase) : raw;
    return u;
  }

  async openPane(labelOpt: string | undefined, urlOpt: string | undefined): Promise<string> {
    const cap = Math.max(this.d.cfg.get().maxPanes, Number(process.env.SM_PANES) > 5 ? Number(process.env.SM_PANES) : 5);
    const sporty = this.sportyCount();
    if (sporty >= cap) {
      throw new Error(`max panes (${cap}) reached`); // PM-3
    }
    const label = labelOpt || this.freeLabel();
    if (this.byLabel(label)) return label; // idempotent re-open
    // NV-6/SEC-5: pane creation with a rejected URL FAILS (fixes S5).
    let url = urlOpt || SPORTY_HOME;
    if (urlOpt !== undefined && !isLoadableURL(normalizeURL(urlOpt))) {
      throw new Error(`invalid or unsafe URL "${urlOpt}" (only http/https)`);
    }
    url = normalizeURL(url) || url;
    return this.createPane({ label, group: 'sportybet', url });
  }

  async openBetano(): Promise<string> {
    const existing = this.betano();
    const cfgUrl = this.d.cfg.get().betanoURL;
    // BT-11/F-3: betanoURL must pass the policy when set.
    let home = BETANO_HOME;
    if (cfgUrl) {
      const n = normalizeURL(cfgUrl);
      if (!n) throw new Error(`invalid or unsafe URL "${cfgUrl}" (only http/https)`);
      home = n;
    }
    if (existing) {
      await this.navigateInternal(existing, home); // BT-1: open while open -> navigate
      return existing.label;
    }
    return this.createPane({ label: 'B', group: 'betano', url: home });
  }

  private async createPane(opts: { label: string; group: PaneGroup; url: string }): Promise<string> {
    const { label, group, url } = opts;
    const createT0 = Date.now();
    const ses = this.sessionFor(group === 'betano' ? 'B' : label);
    // BL-3/BL-5: block list via webRequest with URL filters, not catch-all.
    this.attachBlockList(ses);
    // EL-37: UA without Electron/app tokens. The old Sporty UA lacked the
    // AppleWebKit/Chrome tokens, which real sites treat as an unsupported or
    // bot browser; build a complete Android-Chrome / Windows-Chrome UA from
    // the actual Chromium version instead.
    // UA reduction: real Chrome >= 101 sends "Chrome/<major>.0.0.0", not the full version.
    const chromeMajor = process.versions.chrome.split('.')[0] ?? '0';
    const chromeVer = `${chromeMajor}.0.0.0`;
    const desktopUA = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVer} Safari/537.36`;
    const mobileUA = `Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVer} Mobile Safari/537.36`;
    // SM_UA=desktop is a diagnostic switch: SportyBet panes use the desktop UA too.
    const useDesktopUA = group === 'betano' || process.env.SM_UA === 'desktop';
    ses.setUserAgent(useDesktopUA ? desktopUA : mobileUA);
    const view = new WebContentsView({
      webPreferences: {
        sandbox: true, // SEC-1
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
        webviewTag: false,
        devTools: process.env.SM_DEVTOOLS === '1', // EL-25
        session: ses,
        preload: this.d.preloadPath, // dist/preload/pane/pane.js (phases 3-4)
        spellcheck: false, // pane never needs the spellchecker
      },
    });
    // PM-8: register before the view exists, roll back on failure.
    const pane: Pane = {
      label, group, view, url, returnTo: '', state: {
        load: 'creating', proc: 'ok', script: 'inactive', auth: 'unknown',
      },
      crashedRecentlyAt: 0, autoReloadedOnce: false,
    };
    this.panes.set(label, pane);
    try {
      this.d.win.contentView.addChildView(view); // EL-5
      this.d.router.registerPane(view.webContents, label);
      pane.rpc = paneRpcFor(view.webContents);
      this.wirePaneChannels(pane);
      this.wireEvents(pane);
      const target = this.resolveUrl(url);
      await this.resetNetworkState(ses);

      const loadP = new Promise<void>((resolve) => {
        // Production: usable at dom-ready. Test mode keeps did-finish-load (mock site is fast, scenarios expect it).
        if (this.d.testMode) view.webContents.once('did-finish-load', () => resolve());
        else view.webContents.once('dom-ready', () => resolve());
        view.webContents.once('did-fail-load', () => resolve());
        setTimeout(resolve, 4000); // never hold pane creation (and app startup) hostage to a slow site
      });
      view.webContents.loadURL(target).catch((e: unknown) => {
        // did-fail-load already records the state; avoid an unhandled rejection.
        this.d.log.log(`panel ${label}: loadURL rejected (${String(e).slice(0, 120)})`);
      });
      await loadP;
      pane.url = view.webContents.getURL();
      // Never overwrite a failure recorded by did-fail-load; make a stalled load visible.
      if (pane.state.load === 'creating') {
        if (view.webContents.isLoading()) {
          pane.state.load = 'loading';
          this.d.log.log(`panel ${label}: still loading after creation wait -> ${trunc(safeUrl(pane.url), 90)}`);
        } else {
          pane.state.load = 'ready';
        }
      }
      this.d.log.log(`[webview2] panel: created ${label} -> ${safeUrl(pane.url)}`);
      this.d.log.log(`[perf] ${label} createPane resolved in ${Date.now() - createT0}ms (state ${pane.state.load})`);
      this.d.layout.schedule();
      this.emitLayout();
      this.emitPaneState(pane);
      return label;
    } catch (e) {
      // PM-8: rollback — no ghost row.
      try { this.d.win.contentView.removeChildView(view); } catch { /* ok */ }
      this.d.router.unregisterPane(view.webContents);
      view.webContents.close();
      this.panes.delete(label);
      this.d.log.log(`panel create failed: ${String(e)}`);
      throw new Error(`panel create failed`);
    }
  }

  // PM-2: lowest free P1..Pn.
  private freeLabel(): string {
    for (let n = 1; ; n++) {
      const l = `P${n}`;
      if (!this.byLabel(l)) return l;
    }
  }

  closePane(label: string): Result<Record<string, never>> {
    if (!label) return err('invalid', 'empty label'); // PM-19/B16
    const p = this.byLabel(label);
    if (!p) return err('not_found', `no pane ${label}`);
    this.teardown(p);
    this.d.layout.schedule();
    this.emitLayout();
    return ok({});
  }

  private teardown(p: Pane): void {
    this.d.router.unregisterPane(p.view.webContents);
    try { this.d.win.contentView.removeChildView(p.view); } catch { /* ok */ }
    try { p.view.webContents.close(); } catch { /* ok */ }
    this.panes.delete(p.label);
    p.state.load = 'closed';
    this.d.log.log(`panel ${p.label}: closed`);
    // PM-17/TG-6: closing the target moves it to the first remaining pane.
    if (this.targetLabel === p.label) {
      const next = this.sportyLabels()[0];
      if (next) {
        this.setTarget(next);
        this.d.log.log(`target moved to ${next}`);
      } else {
        this.targetLabel = '';
        this.emitTarget();
      }
    }
  }

  // ---- setCount (PM-9, PM-15, PM-16, PM-19) ---------------------------------

  /**
   * Grow by opening, shrink by closing the END of the list; saves the real
   * count; serialized so overlapping calls queue (PM-15).
   * Failures surface to the caller (PM-16) and the saved count stays real.
   */
  async setCount(n: number, opts: { save: boolean }): Promise<number> {
    const run = async (): Promise<void> => {
      const cap = this.d.cfg.get().maxPanes;
      const want = Math.min(Math.max(1, n), cap);
      const cur = this.sportyPanes().sort((a, b) => labelRank(a.label) - labelRank(b.label));
      let firstError: Error | null = null;
      if (cur.length < want) {
        // Start all missing panes at once: label allocation and registration are
        // synchronous (before the first await), so this is label-safe and N panes
        // load in parallel.
        const opens: Promise<string>[] = [];
        for (let i = cur.length; i < want; i++) opens.push(this.openPane(undefined, undefined));
        const settled = await Promise.allSettled(opens);
        for (const r of settled) {
          if (r.status === 'rejected') {
            firstError = r.reason instanceof Error ? r.reason : new Error(String(r.reason));
            break;
          }
        }
      } else {
        for (let i = want; i < cur.length; i++) {
          this.teardown(cur[i] as Pane); // close from the end of the list
        }
        this.d.layout.schedule();
        this.emitLayout();
      }
      const real = this.sportyCount();
      if (opts.save) {
        try { this.d.cfg.set('paneCount', real); } catch { /* validated above */ }
      }
      if (firstError) throw firstError;
    };
    const prior = this.countQueue;
    const next = prior.then(run);
    this.countQueue = next.then(() => undefined, () => undefined);
    await next;
    return this.sportyCount();
  }

  // ---- navigation (NV-2..NV-8, SEC-5) ---------------------------------------

  async navigate(label: string, url: string): Promise<void> {
    const norm = normalizeURL(url);
    if (!norm) throw new Error(`invalid or unsafe URL "${url}" (only http/https)`);
    const p = this.byLabel(label);
    if (!p) throw new Error(`no pane ${label}`);
    await this.navigateInternal(p, norm);
  }

  async navigateAll(url: string): Promise<void> {
    const norm = normalizeURL(url);
    if (!norm) throw new Error(`invalid or unsafe URL "${url}" (only http/https)`);
    const withCap = async (p: Pane): Promise<void> => {
      try {
        await Promise.race([
          this.navigateInternal(p, norm),
          new Promise<void>((resolve) => setTimeout(resolve, 20000)), // don't wait forever on one pane
        ]);
      } catch (e) {
        if (/ERR_ABORTED/.test(String(e))) return; // superseded navigation, not an error
        throw e;
      }
    };
    const results = await Promise.allSettled(this.sportyPanes().map(withCap)); // NV-2: never Betano
    const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failed) throw failed.reason instanceof Error ? failed.reason : new Error(String(failed.reason));
  }

  private async navigateInternal(p: Pane, url: string): Promise<void> {
    p.state.load = 'loading';
    this.emitPaneState(p);
    const target = this.resolveUrl(url);
    p.url = target;
    await p.view.webContents.loadURL(target);
    p.url = p.view.webContents.getURL();
    this.d.log.log(`panel ${p.label}: -> ${trunc(safeUrl(p.url), 90)}`);
  }

  /** NV-7 helper: window.open in a pane loads the URL in the same pane. */
  loadUrlIn(wc: WebContents, url: string): void {
    for (const p of this.list()) {
      if (p.view.webContents === wc) {
        void this.navigateInternal(p, url).catch((e: unknown) => {
          this.d.log.log(`panel ${p.label}: navigation rejected (${String(e).slice(0, 120)})`);
        });
        return;
      }
    }
  }

  reload(label: string): void {
    const p = this.byLabel(label);
    if (p) p.view.webContents.reload();
  }

  reloadAll(): void { // BT-2: Betano included
    for (const p of this.list()) p.view.webContents.reload();
  }

  freshAll(): void { // EL-16
    for (const p of this.list()) p.view.webContents.reloadIgnoringCache();
  }

  // ---- target (TG-1..TG-6) ---------------------------------------------------

  setTarget(label: string): Result<{ pane: string; url: string }> {
    const p = this.byLabel(label);
    if (!p || p.group !== 'sportybet') {
      return err('invalid', `no SportyBet pane ${label}`); // TG-5
    }
    this.targetLabel = label;
    this.d.log.log(`target: ${label}`);
    this.emitTarget();
    return ok({ pane: label, url: safeUrl(p.url) });
  }

  getTarget(): string {
    return this.targetLabel;
  }

  /** TG-3: acting pane for the toolbar auto-cashout controls. */
  actingPane(): string {
    if (this.targetLabel && this.byLabel(this.targetLabel)) return this.targetLabel;
    return this.sportyLabels()[0] ?? 'P1';
  }

  private emitTarget(): void {
    const p = this.targetLabel ? this.byLabel(this.targetLabel) : undefined;
    for (const v of this.shellViews()) {
      v.webContents.send(EV_CHANNELS.target, {
        pane: this.targetLabel, url: p ? safeUrl(p.url) : '',
      });
    }
  }

  // ---- open bets page (CO-10 helper, CO-16) ----------------------------------

  async openBetsPage(label: string): Promise<void> {
    const p = this.byLabel(label);
    if (!p) throw new Error(`no pane ${label}`);
    // CO-16: remember where we came from (if not already on open bets).
    if (!p.url.includes('my_accounts/open_bets')) {
      p.returnTo = p.url;
    }
    await this.navigateInternal(p, ROUTES.bets);
  }

  async returnTo(label: string): Promise<void> {
    const p = this.byLabel(label);
    if (!p) throw new Error(`no pane ${label}`);
    if (p.returnTo) {
      const back = p.returnTo;
      p.returnTo = '';
      await this.navigateInternal(p, back);
    }
  }

  // ---- block list (BL-3..BL-5) -------------------------------------------------

  private attachedSessions = new WeakSet<Electron.Session>();

  attachBlockList(ses: Electron.Session): void {
    if (this.attachedSessions.has(ses)) return;
    this.attachedSessions.add(ses);
    // Escape hatch: SM_BLOCKLIST=off disables all request blocking. Use it to
    // check whether a blocked host (gstatic / sporty.net / reCAPTCHA) is what
    // breaks the live site's login or rendering (TRD O-12).
    if (process.env.SM_BLOCKLIST === 'off') {
      this.d.log.log('block list DISABLED (SM_BLOCKLIST=off)');
      return;
    }
    // BL-5/P1: filter to listed hosts only; unlisted hosts never hit the handler.
    const allow = parseAllowList(process.env.SM_BLOCK_ALLOW); // debug bisect aid
      const allow = parseAllowList(process.env.SM_BLOCK_ALLOW); // debug bisect aid
    const logBlocked = process.env.SM_BLOCKLOG === '1'; // debug: log each blocked hostname once
    if (allow.length > 0) this.d.log.log(`block list allow-override: ${allow.join(',')}`);
    const logBlocked = process.env.SM_BLOCKLOG === '1'; // debug: log each blocked hostname once
    if (allow.length > 0) this.d.log.log(`block list allow-override: ${allow.join(',')}`);
    const seenBlocked = new Set<string>();
    ses.webRequest.onBeforeRequest({ urls: [...BLOCK_PATTERNS] }, (details, callback) => {
      let host = '';
      try { host = new URL(details.url).hostname; } catch { /* leave empty */ }
      if (blockedURL(details.url) && !hostAllowed(host, allow)) {
        if (logBlocked && host !== '' && !seenBlocked.has(host)) {
          seenBlocked.add(host);
          this.d.log.log(`blocklist: blocked host ${host} (${details.resourceType})`); // hostname only
        }
        callback({ cancel: true });
      } else {
        callback({});
      }
    });
  }
    ses.webRequest.onBeforeRequest({ urls: [...BLOCK_PATTERNS] }, (details, callback) => {
      let host = '';
      try { host = new URL(details.url).hostname; } catch { /* leave empty */ }
      if (blockedURL(details.url) && !hostAllowed(host, allow)) {
        if (logBlocked && host !== '' && !seenBlocked.has(host)) {
          seenBlocked.add(host);
          this.d.log.log(`blocklist: blocked host ${host} (${details.resourceType})`); // hostname only
        }
        callback({ cancel: true });
      } else {
        callback({});
      }
    });
  }
    ses.webRequest.onBeforeRequest({ urls: [...BLOCK_PATTERNS] }, (details, callback) => {
      let host = '';
      try { host = new URL(details.url).hostname; } catch { /* leave empty */ }
      if (blockedURL(details.url) && !hostAllowed(host, allow)) {
        if (logBlocked && host !== '' && !seenBlocked.has(host)) {
          seenBlocked.add(host);
          this.d.log.log(`blocklist: blocked host ${host} (${details.resourceType})`); // hostname only
        }
        callback({ cancel: true });
      } else {
        callback({});
      }
    });
      
}
      
      
    }
    patterns.push('*://google.com/recaptcha*');
    patterns.push('*://www.google.com/recaptcha*');
    ses.webRequest.onBeforeRequest({ urls: patterns }, (details, callback) => {
      if (blockedURL(details.url)) {
        callback({ cancel: true });
      } else {
        callback({});
      }
    });
  }

  /**
   * 4.4 pane -> main channels. All guarded by IpcRouter (sender + main frame
   * + schema) and routed: capture -> MirrorRouter; latency -> LatencyWindow
   * + status event (LT-4); betslip -> pane-status; hello -> script: active
   * (UI-1); betanoGoal -> BetanoTrigger (phase 6).
   */
  private paneChannelsWired = false;

  private wirePaneChannels(p: Pane): void {
    const r = this.d.router;
    if (this.paneChannelsWired) return; // one ipcMain listener per channel,
    // not one per pane: the sender is resolved from the router's registry.
    this.paneChannelsWired = true;
    r.onPane('smb:pane:click', isPaneClick, (msg, label) => {
      this.d.mirror?.onCapture(label, 'pane-click', msg);
    });
    r.onPane('smb:pane:scroll', isPaneScroll, (msg, label) => {
      this.d.mirror?.onCapture(label, 'pane-scroll', msg);
    });
    r.onPane('smb:pane:stake', isPaneStake, (msg, label) => {
      this.d.mirror?.onCapture(label, 'pane-stake', msg);
    });
    r.onPane('smb:pane:latency', isPaneLatency, (msg, label) => {
      if (typeof msg.exec !== 'number') return;
      this.d.latency?.push(msg.exec);
      const lat = this.d.latency;
      for (const v of this.shellViews()) {
        v.webContents.send(EV_CHANNELS.latency, {
          pane: label,
          p50: lat ? lat.p50 : null,
          last: lat ? lat.last : null,
        });
      }
    });
    r.onPane('smb:pane:mirrorMiss', isPaneMirrorMiss, (msg, label) => {
      const n = (this.mirrorMisses.get(label) ?? 0) + 1;
      this.mirrorMisses.set(label, n);
      if (n <= 20 || n % 25 === 0) { // rate-limited: first 20, then every 25th
        this.d.log.log(`[mirror] ${label} could not replay ${msg.kind ?? 'click'} (miss #${n}) sel=${trunc(msg.sel ?? '', 80)}`);
      }
    });
    r.onPane('smb:pane:betslip', isPaneBetslip, (msg, label) => {
      for (const v of this.shellViews()) {
        v.webContents.send(EV_CHANNELS.paneStatus, {
          pane: label, kind: 'betslip', value: msg.count ?? 0,
        });
      }
    });
    r.onPane('smb:pane:betanoGoal', isPaneBetanoGoal, (msg, label) => {
      this.d.onPaneRpcReady?.(p); // no-op unless the goal service needs it
      this.d.onBetanoGoal?.(msg, label);
    });
    r.onPane('smb:pane:hello', isPaneHello, (_msg, label) => {
      // UI-1 / EL-8: the preload ran before first page script. Resolve the
      // pane from the label (the handler is registered once, not per pane).
      const helloPane = this.byLabel(label);
      if (!helloPane) return;
      helloPane.scriptHelloAt = Date.now();
      helloPane.state.script = 'active';
      this.emitPaneState(helloPane);
      if (helloPane.helloTimer) { clearTimeout(helloPane.helloTimer); helloPane.helloTimer = undefined; }
    });
    // UI-1: no hello within 3 s of did-finish-load -> inactive.
    // (timer armed in wireEvents' did-finish-load handler below.)
  }

  // ---- pane events (EL-18, EL-19, UI-1, NF-4) --------------------------------

  private wireEvents(p: Pane): void {
    const wc = p.view.webContents;
    wc.on('did-start-loading', () => {
      if (p.state.load !== 'creating') { p.state.load = 'loading'; this.emitPaneState(p); }
      p.loadStartedAt = Date.now(); // a new document begins: hello must be new
    });
    // Real sites keep long-lived connections / slow third-party assets open, so
    // did-finish-load can take very long. The page is usable at dom-ready:
    // stop showing "loading" from there on.
    wc.on('dom-ready', () => {
      this.d.log.log(`[perf] ${p.label} dom-ready +${p.loadStartedAt ? Date.now() - p.loadStartedAt : -1}ms ${trunc(safeUrl(wc.getURL()), 60)}`);
      if (p.state.load === 'loading' || p.state.load === 'creating') {
        p.state.load = 'ready';
        this.emitPaneState(p);
      }
    });
    wc.on('did-finish-load', () => {
      this.d.log.log(`[perf] ${p.label} did-finish-load +${p.loadStartedAt ? Date.now() - p.loadStartedAt : -1}ms ${trunc(safeUrl(wc.getURL()), 60)}`);
      p.url = wc.getURL();
      p.state.load = 'ready';
      // UI-1: script stays active only if a hello arrived for THIS document
      // (after its did-start-loading).
      if (p.helloTimer) clearTimeout(p.helloTimer);
      const helloIsFresh = p.scriptHelloAt !== undefined && p.loadStartedAt !== undefined
        && p.scriptHelloAt >= p.loadStartedAt;
      if (!helloIsFresh) {
        p.state.script = 'inactive';
        p.helloTimer = setTimeout(() => {
          p.helloTimer = undefined;
          this.emitPaneState(p);
        }, 3000);
      }
      this.emitPaneState(p);
      this.emitLayout();
      // PF-2: prefs re-apply after every page load (SportyBet group only).
      if (p.group === 'sportybet') this.broadcastPrefs();
      // BT-3: the Betano watcher restarts after every Betano page load.
      if (p.group === 'betano') this.d.onBetanoLoaded?.(p.label);
    });
    wc.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
      if (!isMainFrame) return; // subframe failures (blocked ads etc.) are routine
      const cls = classifyLoadFailure(code); // 8.1
      if (cls === 'ignore') {
        this.d.log.log(`panel ${p.label}: load aborted (code ${code}) ${trunc(safeUrl(url), 60)}`);
        return; // a superseding navigation sets the real state
      }
      p.state.load = cls; // 'offline' | 'failed'
      p.state.error = `code ${code} ${desc ?? ''}`.trim();
      this.emitPaneState(p);
      this.d.log.log(`panel ${p.label}: load failed (${p.state.error}) ${trunc(safeUrl(url), 60)}`);
    });
    wc.on('did-navigate', (_e, url) => {
      p.url = url; // EL-18: URL from webContents, never from the page
      this.emitLayout();
    });
    wc.on('did-navigate-in-page', (_e, url) => {
      p.url = url;
      this.emitLayout();
    });
    // NV-8/SEC-5: panes allow only http/https navigations, host unrestricted.
    const denyNonHttp = (ev: Electron.Event, url: string): void => {
      if (!isLoadableURL(url)) {
        ev.preventDefault();
        this.d.log.log(`blocked navigation to ${trunc(safeUrl(url), 90)}`);
      }
    };
    wc.on('will-navigate', denyNonHttp);
    wc.on('will-redirect', denyNonHttp);
    wc.on('unresponsive', () => {
      p.state.proc = 'unresponsive';
      this.emitPaneState(p);
    });
    wc.on('responsive', () => {
      p.state.proc = 'ok';
      this.emitPaneState(p);
    });
    wc.on('render-process-gone', (_e, details) => {
      // NF-4: auto-reload once; a second crash within 60 s stops reloading.
      const now = Date.now();
      this.d.log.log(`panel ${p.label}: render-process-gone (${details.reason})`);
      if (!p.autoReloadedOnce || now - p.crashedRecentlyAt > 60000) {
        p.autoReloadedOnce = true;
        p.crashedRecentlyAt = now;
        p.state.proc = 'ok';
        wc.reload();
      } else {
        p.state.proc = 'crashed'; // UI-1: shown as text + dot within 1 s
        this.emitPaneState(p);
      }
    });
    // EL-21: F8 inside a pane — before-input-event, works before preload ran.
    wc.on('before-input-event', (ev, input) => {
      if (input.type !== 'keyDown' || input.key !== 'F8') return;
      ev.preventDefault();
      if (p.group === 'sportybet') void this.fillLogin(p.label);
    });
  }

  /** UI-1: pane state events to the shell. */
  emitPaneState(p: Pane): void {
    for (const v of this.shellViews()) {
      v.webContents.send(EV_CHANNELS.paneState, {
        label: p.label, ...p.state,
      });
    }
  }

  // ---- fill (LF-4..LF-6, LF-9) — injected by phase 4 --------------------------

  async fillLogin(label: string): Promise<{ result: 'ok' | 'no-form' }> {
    return this.d.fillLogin(label);
  }

  /** LF-6/DK-10: F8 fills last-touched row's pane, else target, else first. */
  lastTouched = '';

  async fillHotkey(): Promise<void> {
    const pick = this.lastTouched || this.targetLabel || this.sportyLabels()[0];
    if (pick && this.byLabel(pick)?.group === 'sportybet') {
      await this.fillLogin(pick);
    }
  }

  // ---- disarm (UI-7) ------------------------------------------------------------

  disarmAll(): void {
    this.goalArmed = false;
    this.d.onArmedChange();
  }

  // ---- goal trigger state (BT-6, BT-9) ------------------------------------------

  private goalArmed = false;

  setGoalArmed(on: boolean): void {
    this.goalArmed = on;
    this.d.log.log(`betano: goal trigger ${on ? 'armed' : 'disarmed'}`);
    for (const v of this.shellViews()) {
      v.webContents.send(EV_CHANNELS.betanoArm, { armed: on });
    }
  }

  isGoalArmed(): boolean {
    return this.goalArmed;
  }

  // ---- phase hooks (filled in phases 3-6) ----------------------------------------

  /** PF-1/PF-2: persist + push prefs to SportyBet panes (phase 6 wires timers). */
  broadcastPrefs(): void {
    const cfg = this.d.cfg.get();
    const prefs = {
      autoAcceptOdds: cfg.autoAcceptOdds,
      autoConfirm: cfg.autoConfirm,
      rebet: cfg.rebet,
      rebetStake: cfg.rebetStake,
    };
    for (const p of this.sportyPanes()) {
      p.view.webContents.send('smb:to-pane:prefs', prefs);
    }
  }

  /** AU-1: enable/disable changes reach the worker registry (phase 6). */
  autocashChanged(label: string): void {
    this.d.onArmedChange();
    void label;
  }

  /** CO-6/CO-7: single-flight Cash Out All (phase 5 wires the full flow). */
  cashOutAll(label: string | undefined): Promise<Result<{ msg: string; err: string }>> {
    return this.d.cashOutAll(label);
  }

  /** CO-1..CO-3, TG-7: bets list for a pane's own session (phase 5). */
  betsList(label: string | undefined): Promise<Result<{ bets: unknown[]; disabled?: boolean; err?: string }>> {
    return this.d.betsList(label);
  }

  // ---- layout/emitters ------------------------------------------------------------

  applyCells(map: Map<string, import('../shared/pure/layout').Cell>): void {
    for (const [label, cell] of map) {
      const p = this.panes.get(label);
      if (p) p.view.setBounds({ x: cell.x, y: cell.y, width: cell.w, height: cell.h });
    }
  }

  emitLayout(): void {
    const pm = this.d.layout;
    const { cells: out, cols, rows } = pm.currentCells();
    const labels = this.orderedLabels();
    const payload = {
      count: this.sportyCount(),
      total: labels.length,
      cols, rows,
      cells: out,
      max: Math.max(this.d.cfg.get().maxPanes, 5),
      panes: labels,
      groups: this.groups(),
      betano: { open: !!this.betano(), armed: false },
    };
    for (const v of this.shellViews()) {
      v.webContents.send(EV_CHANNELS.layout, payload);
    }
  }

  private shellViews(): import('electron').WebContentsView[] {
    // main.ts owns the three shell views; stored via setShellViews.
    return this.shellViewsRef ?? [];
  }

  private shellViewsRef: import('electron').WebContentsView[] | null = null;

  setShellViews(views: import('electron').WebContentsView[]): void {
    this.shellViewsRef = views;
  }

  /** Helper for state:get. */
  snapshot(): Record<string, unknown> {
    const pm = this.d.layout;
    const { cells: out, cols, rows } = pm.currentCells();
    const labels = this.orderedLabels();
    const target = this.targetLabel ? this.byLabel(this.targetLabel) : undefined;
    const cfg = this.d.cfg.get();
    return {
      cells: out, count: this.sportyCount(), total: labels.length,
      max: Math.max(cfg.maxPanes, 5),
      target: { pane: this.targetLabel, url: target ? safeUrl(target.url) : '' },
      autocash: cfg.autoCashout,
      panes: labels, groups: this.groups(),
      betano: { open: !!this.betano(), armed: false },
      cols, rows,
      paneState: Object.fromEntries(this.list().map((p) => [p.label, p.state])),
    };
  }
}

function labelRank(l: string): number {
  const m = /^P(\d+)$/.exec(l);
  return m ? Number(m[1]) : 999;
}
