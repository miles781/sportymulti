// src/shared/ipc.ts — channel names and payload types for every IPC channel
// in TRD section 4. One source of truth for main handlers, preload exposure
// and contract tests (IPC-1..IPC-3).
//
// Every handler returns Result<T> = {ok:true,data} | {ok:false,error:{code,message}}.
// Payloads are validated with hand-rolled guards (no runtime deps in main;
// the TRD allows "zod or equivalent" — these guards are the equivalent and
// are unit-tested in test/unit/ipc-schema.test.ts).

export type Result<T> =
  | { ok: true; data: T }
  | { ok: false; error: { code: 'forbidden' | 'invalid' | 'not_found' | 'error'; message: string } };

export const ok = <T>(data: T): Result<T> => ({ ok: true, data });
export const err = (
  code: 'forbidden' | 'invalid' | 'not_found' | 'error',
  message: string,
): Result<never> => ({ ok: false, error: { code, message } });

// ---- UI -> main (4.2) -------------------------------------------------------

export const UI_CHANNELS = {
  stateGet: 'smb:state:get',
  coreInfo: 'smb:core:info',
  settingsGet: 'smb:settings:get',
  settingsSet: 'smb:settings:set',
  logsTail: 'smb:logs:tail',
  cashAll: 'smb:cash:all',
  targetGet: 'smb:target:get',
  autocashGet: 'smb:autocash:get',
  shellTopbar: 'smb:shell:topbar',
  paneOpen: 'smb:pane:open',
  paneClose: 'smb:pane:close',
  paneCount: 'smb:pane:count',
  paneNavigate: 'smb:pane:navigate',
  paneNavigateAll: 'smb:pane:navigateAll',
  paneReload: 'smb:pane:reload',
  paneReloadAll: 'smb:pane:reloadAll',
  paneFreshAll: 'smb:pane:freshAll',
  paneOpenBets: 'smb:pane:openBets',
  paneReturnTo: 'smb:pane:returnTo',
  targetSet: 'smb:target:set',
  betanoOpen: 'smb:betano:open',
  betanoArm: 'smb:betano:arm',
  accountSave: 'smb:account:save',
  accountFill: 'smb:account:fill',
  prefsSet: 'smb:prefs:set',
  cashBets: 'smb:cash:bets',
  autocashSet: 'smb:autocash:set',
  paneClearSession: 'smb:pane:clearSession',
  logsOpenFolder: 'smb:logs:openFolder',
  appRetryStart: 'smb:app:retryStart',
  automationDisarmAll: 'smb:automation:disarmAll',
} as const;

// ---- main -> UI (4.3) -------------------------------------------------------

export const EV_CHANNELS = {
  layout: 'smb:ev:layout',
  mirrorFlash: 'smb:ev:mirror-flash',
  target: 'smb:ev:target',
  cashStatus: 'smb:ev:cash-status',
  latency: 'smb:ev:latency',
  paneStatus: 'smb:ev:pane-status',
  betanoArm: 'smb:ev:betano-arm',
  betanoGoal: 'smb:ev:betano-goal',
  paneState: 'smb:ev:pane-state',
  toast: 'smb:ev:toast',
  armed: 'smb:ev:armed',
  appError: 'smb:ev:app-error',
} as const;

// ---- pane preload -> main (4.4) --------------------------------------------

export const PANE_IN_CHANNELS = {
  click: 'smb:pane:click',
  scroll: 'smb:pane:scroll',
  stake: 'smb:pane:stake',
  latency: 'smb:pane:latency',
  betslip: 'smb:pane:betslip',
  betanoGoal: 'smb:pane:betanoGoal',
  hello: 'smb:pane:hello',
  rpcReply: 'smb:rpc:reply',
  mirrorMiss: 'smb:pane:mirrorMiss',
} as const;

// ---- main -> pane (4.5) -----------------------------------------------------

export const TO_PANE_CHANNELS = {
  mirrorClick: 'smb:to-pane:mirror-click',
  mirrorScroll: 'smb:to-pane:mirror-scroll',
  mirrorStake: 'smb:to-pane:mirror-stake',
  prefs: 'smb:to-pane:prefs',
  rpc: 'smb:rpc',
} as const;
