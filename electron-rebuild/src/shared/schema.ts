// src/shared/schema.ts — runtime payload guards for IPC-1 ("every payload is
// validated against a schema; unknown fields are rejected") and SEC-16.
// Pure functions, no Electron imports; unit-tested in test/unit/schema.test.ts.

// Label rules: SportyBet pane labels are P1..P<maxCap>; Betano is B (SS-1).
export const isPaneLabel = (v: unknown): v is string =>
  typeof v === 'string' && /^P([1-9]|1[0-9])$/.test(v);
export const isBetanoLabel = (v: unknown): v is string => v === 'B';
export const isAnyLabel = (v: unknown): v is string => isPaneLabel(v) || isBetanoLabel(v);

export const isFiniteNumber = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v);

export const isNonNegFinite = (v: unknown): v is number =>
  isFiniteNumber(v) && v >= 0;

/** Reject unknown top-level fields (IPC-1: "Unknown fields are rejected"). */
export function rejectUnknown<T>(
  obj: unknown,
  allowed: readonly string[],
): obj is T {
  if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) return false;
  for (const k of Object.keys(obj as Record<string, unknown>)) {
    if (!allowed.includes(k)) return false;
  }
  return true;
}

// ---- individual channel schemas (4.2) ---------------------------------------

export interface SettingsGetPayload { key: string }
export function isSettingsGet(v: unknown): v is SettingsGetPayload {
  return rejectUnknown<SettingsGetPayload>(v, ['key']) && typeof (v as SettingsGetPayload).key === 'string';
}

export const SETTING_KEYS = [
  'maxPanes', 'paneCount', 'mirrorClicks', 'mirrorStake', 'syncScroll',
  'cashAbleBets', 'autoAcceptOdds', 'autoConfirm', 'rebet', 'rebetStake',
  'betanoURL', 'betanoScoreSel', 'placeSel', 'stakeSel', 'confirmSel',
  'oddsSel', 'slipSel', 'accounts',
] as const;
export type SettingKey = (typeof SETTING_KEYS)[number];

export interface SettingsSetPayload { key: string; value: unknown }
export function isSettingsSet(v: unknown): v is SettingsSetPayload {
  if (!rejectUnknown<SettingsSetPayload>(v, ['key', 'value'])) return false;
  const p = v as unknown as Record<string, unknown>;
  return typeof p.key === 'string' && 'value' in p; // both fields mandatory
}

export interface LogsTailPayload { n?: number }
export function isLogsTail(v: unknown): v is LogsTailPayload {
  if (!rejectUnknown<LogsTailPayload>(v, ['n'])) return false;
  const p = v as LogsTailPayload;
  return p.n === undefined || (typeof p.n === 'number' && Number.isInteger(p.n));
}

export interface PaneOpenPayload { label?: string; url?: string }
export function isPaneOpen(v: unknown): v is PaneOpenPayload {
  if (!rejectUnknown<PaneOpenPayload>(v, ['label', 'url'])) return false;
  const p = v as PaneOpenPayload;
  return (p.label === undefined || isAnyLabel(p.label))
    && (p.url === undefined || typeof p.url === 'string');
}

export interface PaneClosePayload { label: string }
export function isPaneClose(v: unknown): v is PaneClosePayload {
  return rejectUnknown<PaneClosePayload>(v, ['label'])
    && isAnyLabel((v as PaneClosePayload).label); // PM-19: empty label rejected
}

export interface PaneCountPayload { n: number }
export function isPaneCount(v: unknown): v is PaneCountPayload {
  return rejectUnknown<PaneCountPayload>(v, ['n'])
    && typeof (v as PaneCountPayload).n === 'number'
    && Number.isInteger((v as PaneCountPayload).n);
}

export interface PaneNavigatePayload { label: string; url: string }
export function isPaneNavigate(v: unknown): v is PaneNavigatePayload {
  return rejectUnknown<PaneNavigatePayload>(v, ['label', 'url'])
    && isAnyLabel((v as PaneNavigatePayload).label)
    && typeof (v as PaneNavigatePayload).url === 'string';
}

export interface NavigateAllPayload { url: string }
export function isNavigateAll(v: unknown): v is NavigateAllPayload {
  return rejectUnknown<NavigateAllPayload>(v, ['url'])
    && typeof (v as NavigateAllPayload).url === 'string';
}

export interface LabelPayload { label: string }
export function isLabelPayload(v: unknown): v is LabelPayload {
  return rejectUnknown<LabelPayload>(v, ['label'])
    && isAnyLabel((v as LabelPayload).label);
}

export interface TopbarPayload { height: number }
export function isTopbar(v: unknown): v is TopbarPayload {
  return rejectUnknown<TopbarPayload>(v, ['height'])
    && typeof (v as TopbarPayload).height === 'number'
    && Number.isFinite((v as TopbarPayload).height)
    && (v as TopbarPayload).height > 0;
}

export interface BetanoArmPayload { armed: boolean }
export function isBetanoArm(v: unknown): v is BetanoArmPayload {
  return rejectUnknown<BetanoArmPayload>(v, ['armed'])
    && typeof (v as BetanoArmPayload).armed === 'boolean';
}

export interface AccountSavePayload { label: string; phone: string; pass?: string }
export function isAccountSave(v: unknown): v is AccountSavePayload {
  if (!rejectUnknown<AccountSavePayload>(v, ['label', 'phone', 'pass'])) return false;
  const p = v as AccountSavePayload;
  return isPaneLabel(p.label) && typeof p.phone === 'string'
    && (p.pass === undefined || typeof p.pass === 'string');
}

export interface FillPayload { label: string }
export function isFill(v: unknown): v is FillPayload {
  return rejectUnknown<FillPayload>(v, ['label']) && isPaneLabel((v as FillPayload).label);
}

export interface PrefsPayload {
  autoAcceptOdds: boolean; autoConfirm: boolean; rebet: boolean; rebetStake: number;
}
export function isPrefs(v: unknown): v is PrefsPayload {
  if (!rejectUnknown<PrefsPayload>(v, ['autoAcceptOdds', 'autoConfirm', 'rebet', 'rebetStake'])) return false;
  const p = v as PrefsPayload;
  return typeof p.autoAcceptOdds === 'boolean' && typeof p.autoConfirm === 'boolean'
    && typeof p.rebet === 'boolean' && isFiniteNumber(p.rebetStake) && p.rebetStake >= 0;
}

export const AUTOCASH_MODES = ['%', 'ratio', 'abs'] as const;
export type AutocashMode = (typeof AUTOCASH_MODES)[number];

export interface AutocashSetPayload {
  label: string;
  enabled: boolean;
  targetProfit: number;
  intervalSecs: number; // 0 = keep stored interval (legacy toolbar behavior)
  mode: AutocashMode;
  at: number;
}
export function isAutocashSet(v: unknown): v is AutocashSetPayload {
  if (!rejectUnknown<AutocashSetPayload>(v,
    ['label', 'enabled', 'targetProfit', 'intervalSecs', 'mode', 'at'])) return false;
  const p = v as AutocashSetPayload;
  return isPaneLabel(p.label) && typeof p.enabled === 'boolean'
    && isNonNegFinite(p.targetProfit)
    && Number.isInteger(p.intervalSecs) && p.intervalSecs >= 0
    && (AUTOCASH_MODES as readonly string[]).includes(p.mode)
    && isNonNegFinite(p.at);
}

export interface CashAllPayload { label?: string }
export function isCashAll(v: unknown): v is CashAllPayload {
  if (!rejectUnknown<CashAllPayload>(v, ['label'])) return false;
  const p = v as CashAllPayload;
  return p.label === undefined || isAnyLabel(p.label);
}

export interface CashBetsPayload { label?: string }
export function isCashBets(v: unknown): v is CashBetsPayload {
  if (!rejectUnknown<CashBetsPayload>(v, ['label'])) return false;
  const p = v as CashBetsPayload;
  return p.label === undefined || isPaneLabel(p.label);
}

// ---- pane -> main payload guards (4.4, IPC-2) ---------------------------------

export interface PaneClickMsg { sel?: string; txt?: string; tag?: string; ts?: number }
export function isPaneClick(v: unknown): v is PaneClickMsg {
  if (!rejectUnknown<PaneClickMsg>(v, ['sel', 'txt', 'tag', 'ts'])) return false;
  const p = v as Record<string, unknown>;
  return (p.sel === undefined || typeof p.sel === 'string')
    && (p.txt === undefined || typeof p.txt === 'string')
    && (p.tag === undefined || typeof p.tag === 'string')
    && (p.ts === undefined || typeof p.ts === 'number');
}

export interface PaneMirrorMissMsg { kind?: string; sel?: string }
export function isPaneMirrorMiss(v: unknown): v is PaneMirrorMissMsg {
  if (!rejectUnknown<PaneMirrorMissMsg>(v, ['kind', 'sel'])) return false;
  const p = v as Record<string, unknown>;
  return (p.kind === undefined || typeof p.kind === 'string')
    && (p.sel === undefined || typeof p.sel === 'string');
}

export interface PaneScrollMsg { sel?: string; top?: number }
export function isPaneScroll(v: unknown): v is PaneScrollMsg {
  if (!rejectUnknown<PaneScrollMsg>(v, ['sel', 'top'])) return false;
  const p = v as Record<string, unknown>;
  return (p.sel === undefined || typeof p.sel === 'string')
    && (p.top === undefined || typeof p.top === 'number');
}

export interface PaneStakeMsg { sel?: string; value?: string; ts?: number }
export function isPaneStake(v: unknown): v is PaneStakeMsg {
  if (!rejectUnknown<PaneStakeMsg>(v, ['sel', 'value', 'ts'])) return false;
  const p = v as Record<string, unknown>;
  return (p.sel === undefined || typeof p.sel === 'string')
    && (p.value === undefined || typeof p.value === 'string')
    && (p.ts === undefined || typeof p.ts === 'number');
}

export interface PaneLatencyMsg { recv?: number; exec?: number }
export function isPaneLatency(v: unknown): v is PaneLatencyMsg {
  if (!rejectUnknown<PaneLatencyMsg>(v, ['recv', 'exec'])) return false;
  const p = v as Record<string, unknown>;
  return (p.recv === undefined || typeof p.recv === 'number')
    && (p.exec === undefined || typeof p.exec === 'number');
}

export interface PaneBetslipMsg { count?: number }
export function isPaneBetslip(v: unknown): v is PaneBetslipMsg {
  if (!rejectUnknown<PaneBetslipMsg>(v, ['count'])) return false;
  const p = v as Record<string, unknown>;
  return p.count === undefined || (typeof p.count === 'number' && Number.isInteger(p.count) && p.count >= 0);
}

export interface PaneBetanoGoalMsg { total?: number; from?: number; ts?: number }
export function isPaneBetanoGoal(v: unknown): v is PaneBetanoGoalMsg {
  if (!rejectUnknown<PaneBetanoGoalMsg>(v, ['total', 'from', 'ts'])) return false;
  const p = v as Record<string, unknown>;
  return (p.total === undefined || typeof p.total === 'number')
    && (p.from === undefined || typeof p.from === 'number')
    && (p.ts === undefined || typeof p.ts === 'number');
}

export interface PaneHelloMsg { version?: number }
export function isPaneHello(v: unknown): v is PaneHelloMsg {
  if (!rejectUnknown<PaneHelloMsg>(v, ['version'])) return false;
  const p = v as Record<string, unknown>;
  return p.version === undefined || typeof p.version === 'number';
}
