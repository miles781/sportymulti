// src/main/channels.ts — registers every UI->main channel from TRD 4.2 with
// schema validation (IPC-1, IPC-3, B12). One channel per verb, no string
// switch. Handlers are thin: they call PaneManager / ConfigStore / Logger /
// CashoutService and wrap results as Result<T>.

import type { BaseWindow, WebContentsView } from 'electron';
import { shell as electronShell } from 'electron';
import type { ConfigStore } from './configStore';
import type { Logger } from './logger';
import type { IpcRouter } from './ipcRouter';
import type { PaneManager } from './paneManager';
import type { LayoutService } from './layoutService';
import type { CredentialStore } from './credentialStore';
import { EV_CHANNELS, ok, err } from '../shared/ipc';
import {
  isSettingsGet, isSettingsSet, isLogsTail, isPaneOpen, isPaneClose,
  isPaneCount, isPaneNavigate, isNavigateAll, isLabelPayload, isTopbar,
  isBetanoArm, isAccountSave, isFill, isPrefs, isAutocashSet,
  isCashAll, isCashBets, SETTING_KEYS,
} from '../shared/schema';
import { safeUrl } from '../shared/pure/redact';

/** Guard for channels with no payload. */
const isDrawerOpen = (v: unknown): v is { tab: 'set' | 'bets' | 'logs' } =>
  typeof v === 'object' && v !== null
  && ['set', 'bets', 'logs'].includes((v as { tab?: string }).tab ?? '');

const isVoid = (v: unknown): v is Record<string, never> => v === undefined || v === null || (typeof v === 'object' && Object.keys(v as object).length === 0);

export interface ChannelDeps {
  router: IpcRouter;
  cfg: ConfigStore;
  log: Logger;
  panes: PaneManager;
  layout: LayoutService;
  creds: CredentialStore;
  getShellViews(): { top: WebContentsView; bottom: WebContentsView; drawer: WebContentsView };
  app: { version: string; dataDir: string; dryRun: boolean };
  win?: BaseWindow;
  /** phase 6: worker registry sync + trigger (undefined until services load). */
  services?: {
    syncWorker(label: string): void;
    trigger: { arm(on: boolean): void; isArmed(): boolean };
  };
  /** DK-5: drawer open/close lives in main (the drawer is its own view). */
  drawer?: { open(tab: 'set' | 'bets' | 'logs'): Promise<void>; close(): void };
  /** UI-5: main-side native confirm, default Cancel. */
  confirm?(title: string, message: string, detail?: string): Promise<boolean>;
}

export function registerShellChannels(d: ChannelDeps): void {
  const r = d.router;
  d.panes.setShellViews([d.getShellViews().top, d.getShellViews().bottom, d.getShellViews().drawer]);

  // 4.2: get-state
  r.handleUI('smb:state:get', isVoid, async () => ok(d.panes.snapshot()));

  // core-info (EL replaced): Electron/Chromium/Node versions + paths (ST-9).
  r.handleUI('smb:core:info', isVoid, async () => { d.log.log('shell-ui: top bar connected (smb:core:info served)'); return ok({
    appVersion: d.app.version,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    mode: 'local',
    maxPanes: d.cfg.get().maxPanes,
    dataDir: d.app.dataDir,
    logDir: d.log.logDir,
  }); });

  // settings-get (ST-1): the key set, except layout (CFG-3). Unknown keys
  // return null — but only after checking the allow-list (no autocash fallback).
  r.handleUI('smb:settings:get', isSettingsGet, async (p) => {
    const cfg = d.cfg.get();
    if (!SETTING_KEYS.includes(p.key as (typeof SETTING_KEYS)[number])) {
      return ok(null);
    }
    if (p.key === 'accounts') {
      return ok(d.creds.publicView()); // LF-8: phone + hasPass only
    }
    const v = (cfg as unknown as Record<string, unknown>)[p.key];
    return ok(v === undefined ? null : v);
  });

  // settings-set (ST-5, S6): validated, throws with a reason, creates nothing.
  r.handleUI('smb:settings:set', isSettingsSet, async (p) => {
    if (p.key === 'accounts') return err('invalid', 'accounts cannot be set directly');
    if (!SETTING_KEYS.includes(p.key as (typeof SETTING_KEYS)[number])) {
      return err('invalid', `unknown setting: ${p.key}`);
    }
    try {
      d.cfg.set(p.key, p.value);
    } catch (e) {
      return err('invalid', String(e instanceof Error ? e.message : e));
    }
    // PM-10: lowering maxPanes closes the extras; raising never opens.
    if (p.key === 'maxPanes' && typeof p.value === 'number') {
      const open = d.panes.sportyCount();
      if (p.value < open) await d.panes.setCount(p.value, { save: false });
    }
    return ok({});
  });

  // logs-tail (LG-2)
  r.handleUI('smb:logs:tail', isLogsTail, async (p) => ok(d.log.tail(p?.n ?? 0)));

  // logs:openFolder (LG-7)
  r.handleUI('smb:logs:openFolder', isVoid, async () => {
    electronShell.openPath(d.log.logDir);
    return ok({});
  });

  // pane:open
  r.handleUI('smb:pane:open', isPaneOpen, async (p) => {
    try {
      const label = await d.panes.openPane(p.label, p.url);
      return ok(label);
    } catch (e) {
      return err('error', String(e instanceof Error ? e.message : e));
    }
  });

  // pane:close
  r.handleUI('smb:pane:close', isPaneClose, async (p) => {
    const res = d.panes.closePane(p.label);
    if (!res.ok) return res;
    return ok(res.data);
  });

  // pane:count (PM-9, PM-15, PM-16)
  r.handleUI('smb:pane:count', isPaneCount, async (p) => {
    try {
      const real = await d.panes.setCount(p.n, { save: true });
      return ok(real);
    } catch (e) {
      // PM-16: error reaches the UI, saved count is the real one.
      return err('error', String(e instanceof Error ? e.message : e));
    }
  });

  // pane:navigate
  r.handleUI('smb:pane:navigate', isPaneNavigate, async (p) => {
    try {
      await d.panes.navigate(p.label, p.url);
      return ok({});
    } catch (e) {
      return err('error', String(e instanceof Error ? e.message : e));
    }
  });

  // pane:navigateAll
  r.handleUI('smb:pane:navigateAll', isNavigateAll, async (p) => {
    try {
      await d.panes.navigateAll(p.url);
      return ok({});
    } catch (e) {
      return err('error', String(e instanceof Error ? e.message : e));
    }
  });

  // pane:reload / reloadAll / freshAll
  r.handleUI('smb:pane:reload', isLabelPayload, async (p) => {
    d.panes.reload(p.label);
    return ok({});
  });
  r.handleUI('smb:pane:reloadAll', isVoid, async () => {
    d.panes.reloadAll();
    return ok({});
  });
  r.handleUI('smb:pane:freshAll', isVoid, async () => {
    d.panes.freshAll();
    return ok({});
  });

  // pane:openBets / returnTo (CO-16)
  r.handleUI('smb:pane:openBets', isLabelPayload, async (p) => {
    try {
      await d.panes.openBetsPage(p.label);
      return ok({});
    } catch (e) {
      return err('error', String(e instanceof Error ? e.message : e));
    }
  });
  r.handleUI('smb:pane:returnTo', isLabelPayload, async (p) => {
    try {
      await d.panes.returnTo(p.label);
      return ok({});
    } catch (e) {
      return err('error', String(e instanceof Error ? e.message : e));
    }
  });

  // pane:clearSession (SS-2)
  r.handleUI('smb:pane:clearSession', isLabelPayload, async (p) => {
    try {
      await d.panes.clearSession(p.label);
      return ok({});
    } catch (e) {
      return err('error', String(e instanceof Error ? e.message : e));
    }
  });

  // target:get / target:set (TG-1, TG-4, TG-5)
  r.handleUI('smb:target:get', isVoid, async () => {
    const label = d.panes.getTarget();
    const p = label ? d.panes.byLabel(label) : undefined;
    return ok({ pane: label, url: p ? safeUrl(p.url) : '' });
  });
  r.handleUI('smb:target:set', isLabelPayload, async (p) => {
    const res = d.panes.setTarget(p.label);
    if (!res.ok) return res;
    return ok(res.data);
  });

  // betano:open / arm (BT-1, BT-6, BT-9 is enforced by the shell's confirm)
  r.handleUI('smb:betano:open', isVoid, async () => {
    try {
      const label = await d.panes.openBetano();
      return ok(label);
    } catch (e) {
      return err('error', String(e instanceof Error ? e.message : e));
    }
  });
  r.handleUI('smb:betano:arm', isBetanoArm, async (p) => {
    if (p.armed && d.confirm) {
      const n = d.panes.sportyCount();
      const go = await d.confirm(
        'Arm goal trigger',
        `This will place bets in ${n} pane(s) when Betano's score rises.`,
        'The trigger clicks the staged place-bet button in every SportyBet pane.',
      );
      if (!go) return ok({ armed: false });
    }
    d.services?.trigger.arm(p.armed);
    d.panes.setGoalArmed(p.armed);
    return ok({ armed: p.armed });
  });

  // account:save (LF-8)
  r.handleUI('smb:account:save', isAccountSave, async (p) => {
    try {
      return ok(d.creds.save(p.label, p.phone, p.pass));
    } catch (e) {
      return err('error', String(e instanceof Error ? e.message : e));
    }
  });

  // account:fill (LF-4, LF-5, LF-9)
  r.handleUI('smb:account:fill', isFill, async (p) => {
    try {
      return ok(await d.panes.fillLogin(p.label));
    } catch (e) {
      return err('error', String(e instanceof Error ? e.message : e));
    }
  });

  // prefs:set (PF-1, PF-8)
  r.handleUI('smb:prefs:set', isPrefs, async (p) => {
    try {
      d.cfg.set('autoAcceptOdds', p.autoAcceptOdds);
      d.cfg.set('autoConfirm', p.autoConfirm);
      d.cfg.set('rebet', p.rebet);
      if (p.rebetStake > 0) d.cfg.set('rebetStake', p.rebetStake);
    } catch (e) {
      return err('invalid', String(e instanceof Error ? e.message : e));
    }
    d.panes.broadcastPrefs();
    return ok({});
  });

  // cash:all (CO-6, CO-7, CO-11) — confirmation first, then single-flight.
  r.handleUI('smb:cash:all', isCashAll, async (p) => {
    if (d.confirm) {
      const names = p.label ? [p.label] : d.panes.sportyLabels();
      const okToRun = await d.confirm(
        'Cash Out All',
        'This will cash out every cashable bet on: ' + (names.join(', ') || 'no panes'),
        'The action presses the real cash-out buttons. Continue?',
      );
      if (!okToRun) return ok({ msg: 'cancelled', err: '' });
    }
    return d.panes.cashOutAll(p.label);
  });

  // cash:bets (CO-1..CO-3, TG-7)
  r.handleUI('smb:cash:bets', isCashBets, async (p) => {
    return d.panes.betsList(p.label);
  });

  // autocash:get / set (AU-1..AU-13)
  r.handleUI('smb:autocash:get', isVoid, async () => ok(d.cfg.get().autoCashout));
  r.handleUI('smb:autocash:set', isAutocashSet, async (p) => {
    try {
      d.cfg.setAutoCash(p.label, {
        enabled: p.enabled, targetProfit: p.targetProfit,
        intervalSecs: p.intervalSecs, mode: p.mode, at: p.at,
      });
    } catch (e) {
      return err('invalid', String(e instanceof Error ? e.message : e));
    }
    if (p.enabled && d.confirm) {
      const at = p.mode === '%' ? `${p.at}%` : p.mode === 'ratio' ? `${p.at}x` : `₦${p.at}`;
      const go = await d.confirm(
        'Enable auto cash-out',
        `Auto cash-out on ${p.label} at ${at} will press the real cash-out button.`,
      );
      if (!go) {
        try { d.cfg.setAutoCash(p.label, { enabled: false }); } catch { /* ignore */ }
        return ok(d.cfg.get().autoCashout);
      }
    }
    d.services?.syncWorker(p.label);
    d.panes.autocashChanged(p.label);
    return ok(d.cfg.get().autoCashout);
  });

  // shell:topbar (PM-6, EL-35)
  r.handleUI('smb:shell:topbar', isTopbar, async (p) => {
    d.layout.setTopBarHeight(p.height);
    return ok({});
  });

  // drawer:open / drawer:close (DK-4, DK-5)
  r.handleUI('smb:drawer:open', isDrawerOpen, async (p) => {
    if (!d.drawer) return err('error', 'drawer not available');
    await d.drawer.open(p.tab);
    return ok({});
  });
  r.handleUI('smb:drawer:close', isVoid, async () => {
    d.drawer?.close();
    return ok({});
  });

  // app:retryStart (UI-9)
  r.handleUI('smb:app:retryStart', isVoid, async () => {
    // The shell reloads itself; startup restore is main-driven (PM-12) so it
    // already happened. Re-emit the current state.
    d.panes.emitLayout();
    return ok({});
  });

  // automation:disarmAll (UI-7)
  r.handleUI('smb:automation:disarmAll', isVoid, async () => {
    d.panes.disarmAll();
    d.services?.trigger.arm(false);
    for (const label of Object.keys(d.cfg.get().autoCashout)) {
      try { d.cfg.setAutoCash(label, { enabled: false }); } catch { /* ignore */ }
      d.services?.syncWorker(label);
    }
    return ok({});
  });

  // Legacy import offer (CFG-5): check + import + delete, three verbs.
  r.handleUI('smb:legacy:check', isVoid, async () => {
    return ok(d.creds.findLegacyConfig());
  });
  r.handleUI('smb:legacy:import', isVoid, async () => {
    const found = d.creds.findLegacyConfig();
    if (!found) return ok({ imported: false });
    return ok(d.creds.importLegacy(found.path));
  });
  r.handleUI('smb:legacy:delete', isVoid, async () => {
    const found = d.creds.findLegacyConfig();
    if (!found) return ok({ deleted: false });
    return ok({ deleted: d.creds.deleteLegacy(found.path) });
  });

  void EV_CHANNELS; // events are emitted from the services
}
