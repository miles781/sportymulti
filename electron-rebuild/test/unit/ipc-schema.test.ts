// test/unit/ipc-schema.test.ts — IPC-1 payload schema validation: valid
// payload passes, invalid is rejected, unknown fields rejected.
import { describe, expect, it } from 'vitest';
import {
  isSettingsGet, isSettingsSet, isLogsTail, isPaneOpen, isPaneClose,
  isPaneCount, isPaneNavigate, isNavigateAll, isLabelPayload, isTopbar,
  isBetanoArm, isAccountSave, isFill, isPrefs, isAutocashSet, isCashAll,
  isCashBets,
} from '../../src/shared/schema';

describe('IPC-1 schema guards', () => {
  it('settings-get: valid / invalid / unknown-field', () => {
    expect(isSettingsGet({ key: 'maxPanes' })).toBe(true);
    expect(isSettingsGet({})).toBe(false);
    expect(isSettingsGet({ key: 'x', extra: 1 })).toBe(false);
    expect(isSettingsGet({ key: 5 })).toBe(false);
  });
  it('settings-set: valid / invalid', () => {
    expect(isSettingsSet({ key: 'rebetStake', value: 10 })).toBe(true);
    expect(isSettingsSet({ key: 'rebetStake' })).toBe(false);
    expect(isSettingsSet('x')).toBe(false);
  });
  it('logs-tail: n optional integer', () => {
    expect(isLogsTail({})).toBe(true);
    expect(isLogsTail({ n: 200 })).toBe(true);
    expect(isLogsTail({ n: 'x' })).toBe(false);
    expect(isLogsTail({ n: 1.5 })).toBe(false);
    expect(isLogsTail({ n: 5, extra: true })).toBe(false);
  });
  it('pane-open: label/url optional strings', () => {
    expect(isPaneOpen({})).toBe(true);
    expect(isPaneOpen({ label: 'P1' })).toBe(true);
    expect(isPaneOpen({ label: 'B' })).toBe(true);
    expect(isPaneOpen({ label: 'XX' })).toBe(false);
    expect(isPaneOpen({ url: 'javascript:alert(1)' })).toBe(true); // policy checked in main
    expect(isPaneOpen({ url: 5 })).toBe(false);
  });
  it('pane-close (PM-19): empty label rejected', () => {
    expect(isPaneClose({ label: 'P1' })).toBe(true);
    expect(isPaneClose({ label: '' })).toBe(false);
    expect(isPaneClose({ label: 'P9' })).toBe(true); // existence is main's check
    expect(isPaneClose({})).toBe(false);
  });
  it('pane-count: integer n', () => {
    expect(isPaneCount({ n: 3 })).toBe(true);
    expect(isPaneCount({ n: 3.5 })).toBe(false);
    expect(isPaneCount({ n: '3' })).toBe(false);
  });
  it('navigate / navigateAll', () => {
    expect(isPaneNavigate({ label: 'P2', url: 'https://x/' })).toBe(true);
    expect(isPaneNavigate({ label: '', url: 'https://x/' })).toBe(false);
    expect(isNavigateAll({ url: 'https://x/' })).toBe(true);
    expect(isNavigateAll({})).toBe(false);
  });
  it('label payloads: pane or Betano label', () => {
    expect(isLabelPayload({ label: 'P1' })).toBe(true);
    expect(isLabelPayload({ label: 'B' })).toBe(true);
    expect(isLabelPayload({ label: '' })).toBe(false);
    expect(isLabelPayload({ label: 'Z' })).toBe(false);
  });
  it('topbar (PM-6): positive number', () => {
    expect(isTopbar({ height: 72 })).toBe(true);
    expect(isTopbar({ height: 0 })).toBe(false);
    expect(isTopbar({ height: -5 })).toBe(false);
    expect(isTopbar({})).toBe(false);
  });
  it('betano-arm: boolean', () => {
    expect(isBetanoArm({ armed: true })).toBe(true);
    expect(isBetanoArm({ armed: 'yes' })).toBe(false);
  });
  it('account-save (LF-8): pane label, phone string, optional pass', () => {
    expect(isAccountSave({ label: 'P1', phone: '0803' })).toBe(true);
    expect(isAccountSave({ label: 'P1', phone: '0803', pass: 'x' })).toBe(true);
    expect(isAccountSave({ label: 'B', phone: '0803' })).toBe(false);
    expect(isAccountSave({ label: 'P1', phone: 5 })).toBe(false);
  });
  it('fill: pane label only', () => {
    expect(isFill({ label: 'P3' })).toBe(true);
    expect(isFill({ label: 'B' })).toBe(false);
  });
  it('prefs: four typed fields', () => {
    expect(isPrefs({ autoAcceptOdds: true, autoConfirm: false, rebet: true, rebetStake: 10 })).toBe(true);
    expect(isPrefs({ autoAcceptOdds: true, autoConfirm: false, rebet: true, rebetStake: -1 })).toBe(false);
    expect(isPrefs({ autoAcceptOdds: 1, autoConfirm: false, rebet: true, rebetStake: 1 })).toBe(false);
  });
  it('autocash-set (AU-13): full validation', () => {
    const good = { label: 'P1', enabled: true, targetProfit: 100, intervalSecs: 5, mode: '%', at: 20 };
    expect(isAutocashSet(good)).toBe(true);
    expect(isAutocashSet({ ...good, label: 'Pzzz' })).toBe(false);
    expect(isAutocashSet({ ...good, mode: 'foo' })).toBe(false);
    expect(isAutocashSet({ ...good, targetProfit: -1 })).toBe(false);
    expect(isAutocashSet({ ...good, at: 'x' })).toBe(false);
    expect(isAutocashSet({ ...good, intervalSecs: 1.5 })).toBe(false);
  });
  it('cash:all / cash:bets', () => {
    expect(isCashAll({})).toBe(true);
    expect(isCashAll({ label: 'P1' })).toBe(true);
    expect(isCashAll({ label: 'B' })).toBe(true);
    expect(isCashAll({ label: 'x' })).toBe(false);
    expect(isCashBets({})).toBe(true);
    expect(isCashBets({ label: 'P2' })).toBe(true);
    expect(isCashBets({ label: 'B' })).toBe(false);
  });
  it('B12: no args-slicing panic analog — wrong shape always false', () => {
    expect(isCashAll(null)).toBe(false);
    expect(isCashAll([])).toBe(false);
    expect(isCashAll('P1')).toBe(false);
  });
});
