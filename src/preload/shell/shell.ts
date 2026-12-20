// src/preload/shell/shell.ts — the one typed function per channel (4.6,
// SEC-8). No ipcRenderer leak: only frozen, named functions.
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { Result } from '../../shared/ipc';

const invoke = async <T>(ch: string, payload?: unknown): Promise<T> => {
  const r = (await ipcRenderer.invoke(ch, payload)) as Result<T>;
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.data;
};

const on = (ch: string, cb: (payload: unknown) => void): (() => void) => {
  const h = (_e: IpcRendererEvent, payload: unknown): void => cb(payload);
  ipcRenderer.on(ch, h);
  return () => ipcRenderer.off(ch, h);
};

// UI-3: every call goes through this wrapper — errors reach the caller as
// rejections; the shell UI catches them and shows a toast + re-enables.
const smb = Object.freeze({
  // state
  state: () => invoke('smb:state:get'),
  coreInfo: () => invoke('smb:core:info'),
  settingsGet: (key: string) => invoke('smb:settings:get', { key }),
  settingsSet: (key: string, value: unknown) => invoke('smb:settings:set', { key, value }),
  logsTail: (n?: number) => invoke<string[]>('smb:logs:tail', { n }),
  logsOpenFolder: () => invoke('smb:logs:openFolder'),
  // panes
  paneOpen: (label?: string, url?: string) => invoke<string>('smb:pane:open', { label, url }),
  paneClose: (label: string) => invoke('smb:pane:close', { label }),
  paneCount: (n: number) => invoke<number>('smb:pane:count', { n }),
  paneNavigate: (label: string, url: string) => invoke('smb:pane:navigate', { label, url }),
  paneNavigateAll: (url: string) => invoke('smb:pane:navigateAll', { url }),
  paneReload: (label: string) => invoke('smb:pane:reload', { label }),
  paneReloadAll: () => invoke('smb:pane:reloadAll'),
  paneFreshAll: () => invoke('smb:pane:freshAll'),
  paneOpenBets: (label: string) => invoke('smb:pane:openBets', { label }),
  paneReturnTo: (label: string) => invoke('smb:pane:returnTo', { label }),
  paneClearSession: (label: string) => invoke('smb:pane:clearSession', { label }),
  // target / betano
  targetGet: () => invoke('smb:target:get'),
  targetSet: (label: string) => invoke('smb:target:set', { label }),
  betanoOpen: () => invoke<string>('smb:betano:open'),
  betanoArm: (armed: boolean) => invoke('smb:betano:arm', { armed }),
  // accounts
  accountSave: (label: string, phone: string, pass?: string) =>
    invoke('smb:account:save', { label, phone, pass }),
  accountFill: (label: string) => invoke('smb:account:fill', { label }),
  // prefs / cash / autocash
  prefsSet: (p: { autoAcceptOdds: boolean; autoConfirm: boolean; rebet: boolean; rebetStake: number }) =>
    invoke('smb:prefs:set', p),
  cashOutAll: (label?: string) => invoke('smb:cash:all', { label }),
  cashBets: (label?: string) => invoke('smb:cash:bets', { label }),
  autocashGet: () => invoke('smb:autocash:get'),
  autocashSet: (p: { label: string; enabled: boolean; targetProfit: number; intervalSecs: number; mode: '%' | 'ratio' | 'abs'; at: number }) =>
    invoke('smb:autocash:set', p),
  // misc
  shellTopbar: (height: number) => invoke('smb:shell:topbar', { height }),
  drawerOpen: (tab: 'set' | 'bets' | 'logs') => invoke('smb:drawer:open', { tab }),
  drawerClose: () => invoke('smb:drawer:close'),
  appRetryStart: () => invoke('smb:app:retryStart'),
  disarmAll: () => invoke('smb:automation:disarmAll'),
  legacyCheck: () => invoke('smb:legacy:check'),
  legacyImport: () => invoke('smb:legacy:import'),
  legacyDelete: () => invoke('smb:legacy:delete'),
  // events (4.3)
  onLayout: (cb: (p: unknown) => void) => on('smb:ev:layout', cb),
  onTarget: (cb: (p: unknown) => void) => on('smb:ev:target', cb),
  onCashStatus: (cb: (p: unknown) => void) => on('smb:ev:cash-status', cb),
  onLatency: (cb: (p: unknown) => void) => on('smb:ev:latency', cb),
  onPaneStatus: (cb: (p: unknown) => void) => on('smb:ev:pane-status', cb),
  onPaneState: (cb: (p: unknown) => void) => on('smb:ev:pane-state', cb),
  onBetanoArm: (cb: (p: unknown) => void) => on('smb:ev:betano-arm', cb),
  onBetanoGoal: (cb: (p: unknown) => void) => on('smb:ev:betano-goal', cb),
  onToast: (cb: (p: unknown) => void) => on('smb:ev:toast', cb),
  onArmed: (cb: (p: unknown) => void) => on('smb:ev:armed', cb),
  onAppError: (cb: (p: unknown) => void) => on('smb:ev:app-error', cb),
  // UI-level messages from main's menu (open drawer etc.)
  onUiCommand: (cb: (p: unknown) => void) => on('smb:ui:openDrawer', cb),
  onFocusUrl: (cb: (p: unknown) => void) => on('smb:ui:focusUrl', cb),
});

contextBridge.exposeInMainWorld('smb', smb);
