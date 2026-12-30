// src/shared/pure/shim-cash.ts — the main-world cash-out DOM driver, ported
// from legacy smCashJS (panelscript.go:414-469). Runs in the PAGE's main
// world via contextBridge.executeInMainWorld (AD-4) because it needs
// __vueParentComponent on real DOM nodes.
//
// [Fix] applied:
//   CO-9  count() includes ENABLED buttons only (B15; legacy counted all).
//
// Kept verbatim from legacy (CO-5, CO-8):
//   - Vue-aware click: nearest __vueParentComponent.ctx.handleClick, ≤6
//     component ancestors, ≤25 element ancestors, else .click().
//   - Bet-id matching: depth ≤2 over props (≤40 keys), id/orderId/betId.
//   - pick(id) marks the chosen button with [data-sm-pick]; press() drives it.
//   - loginWall / dismissIntro / confirm / outcome / dismiss behaviors.
//
// Exported as a factory so executeInMainWorld can serialize it (the Electron
// 35 serializer rejects method shorthand — all methods are function
// expressions; see spikes/PHASE0-REPORT.md finding 3).

// NOTE: the factory MUST be self-contained (no module-scope references):
// contextBridge.executeInMainWorld serializes the function and evaluates it
// in the page's main world, where this module's scope does not exist. The
// same applies to the test evaluator. Keep every constant INSIDE.
export function createCashHelpers(): CashHelpers {
  const BTN = '[data-op="openbet__cashout_btn"]';
  const CONFIRM_BTN = '[data-op="open_bets__cashout_confirm"]';
  const vueClick = function (btn: HTMLElement): 'vue' | 'click' {
    let el: HTMLElement | null = btn;
    while (el) {
      const c = (el as unknown as { __vueParentComponent?: unknown }).__vueParentComponent as
        | { ctx?: { handleClick?: () => void }; proxy?: { handleClick?: () => void } }
        | undefined;
      const ctx = c && (c.ctx || c.proxy);
      if (ctx && typeof ctx.handleClick === 'function') {
        ctx.handleClick();
        return 'vue';
      }
      el = el.parentElement;
    }
    btn.click();
    return 'click';
  };

  const holdsId = function (v: unknown, id: string, depth: number): boolean {
    if (v == null || depth > 2) return false;
    if (typeof v === 'string' || typeof v === 'number') return String(v) === id;
    if (typeof v !== 'object') return false;
    const o = v as Record<string, unknown>;
    if (String(o.id) === id || String(o.orderId) === id || String(o.betId) === id) return true;
    if (depth < 2) {
      for (const k of Object.keys(o).slice(0, 40)) {
        try { if (holdsId(o[k], id, depth + 1)) return true; } catch { /* ignore */ }
      }
    }
    return false;
  };

  const betIdOf = function (btn: HTMLElement, id: string): boolean {
    let el: HTMLElement | null = btn;
    for (let k = 0; el && k < 25; k++, el = el.parentElement) {
      let c = (el as unknown as { __vueParentComponent?: unknown }).__vueParentComponent as
        | { props?: unknown; parent?: unknown }
        | undefined;
      for (let d = 0; c && d < 6; d++, c = c.parent as typeof c) {
        try { if (holdsId(c.props, id, 0)) return true; } catch { /* ignore */ }
      }
    }
    return false;
  };

  const enabled = function (b: HTMLButtonElement): boolean {
    return !b.disabled && !b.classList.contains('is-disabled') && b.offsetWidth > 0;
  };

  const amountOf = function (b: HTMLElement): number | null {
    const m = ((b as HTMLElement).innerText || '').replace(/,/g, '').match(/(\d+(?:\.\d+)?)/);
    return m && m[1] !== undefined ? parseFloat(m[1]) : null;
  };

  return {
    // CO-9 [Fix]: enabled buttons only.
    count: function (): number {
      return Array.from(document.querySelectorAll(BTN)).filter((b) => enabled(b as HTMLButtonElement)).length;
    },
    loginWall: function (): boolean {
      return /log in to see your open bets/i.test(document.body?.innerText || '');
    },
    dismissIntro: function (): boolean {
      const x = document.querySelector('[data-op="openbet-live-stream-track-feature-intro-close-button"]');
      if (x) (x as HTMLElement).click();
      return !!x;
    },
    // pick(id): that bet's button (null-safe when unidentifiable), else the
    // first enabled one. Marks with [data-sm-pick].
    pick: function (id?: string): { found: boolean; enabled?: boolean; amount?: number | null; total: number } {
      Array.from(document.querySelectorAll('[data-sm-pick]')).forEach((e) => e.removeAttribute('data-sm-pick'));
      const btns = Array.from(document.querySelectorAll(BTN)) as HTMLButtonElement[];
      const b = id ? btns.find((x) => betIdOf(x, id)) : btns.find((x) => enabled(x));
      if (!b) return { found: false, total: btns.length };
      b.setAttribute('data-sm-pick', '1');
      return { found: true, enabled: enabled(b), amount: amountOf(b), total: btns.length };
    },
    press: function (): 'vue' | 'click' | null {
      const b = document.querySelector('[data-sm-pick]');
      return b ? vueClick(b as HTMLElement) : null;
    },
    confirmPresent: function (): boolean {
      return !!document.querySelector(CONFIRM_BTN);
    },
    confirm: function (): 'vue' | 'click' | null {
      const b = document.querySelector(CONFIRM_BTN);
      return b ? vueClick(b as HTMLElement) : null;
    },
    outcome: function (): 'success' | 'error' | '' {
      if (document.querySelector('button.cashout-successful-button')) return 'success';
      if (document.querySelector('[data-cms-key="try_again"]')) return 'error';
      if (document.querySelector('[data-cms-key="ok"]')) return 'success';
      return '';
    },
    dismiss: function (): boolean {
      const e = document.querySelector('button.cashout-successful-button')
        || document.querySelector('[data-cms-key="ok"]')
        || document.querySelector('[data-cms-key="try_again"]');
      if (e) (e as HTMLElement).click();
      return !!e;
    },
  };
}

/**
 * SEC-7 / AD-4: the ONE function handed to contextBridge.executeInMainWorld.
 * It must be entirely self-contained (closure-free): executeInMainWorld
 * serializes exactly this function. The driver logic is inlined from
 * createCashHelpers (kept in sync by cash-driver.test.ts).
 */
export function cashDriver(method: string, id?: string): unknown {
  const BTN = '[data-op="openbet__cashout_btn"]';
  const CONFIRM_BTN = '[data-op="open_bets__cashout_confirm"]';
  const vueClick = function (btn: HTMLElement): 'vue' | 'click' {
    let el: HTMLElement | null = btn;
    while (el) {
      const c = (el as unknown as { __vueParentComponent?: unknown }).__vueParentComponent as
        | { ctx?: { handleClick?: () => void }; proxy?: { handleClick?: () => void } }
        | undefined;
      const ctx = c && (c.ctx || c.proxy);
      if (ctx && typeof ctx.handleClick === 'function') { ctx.handleClick(); return 'vue'; }
      el = el.parentElement;
    }
    btn.click();
    return 'click';
  };
  const holdsId = function (v: unknown, want: string, depth: number): boolean {
    if (v == null || depth > 2) return false;
    if (typeof v === 'string' || typeof v === 'number') return String(v) === want;
    if (typeof v !== 'object') return false;
    const o = v as Record<string, unknown>;
    if (String(o.id) === want || String(o.orderId) === want || String(o.betId) === want) return true;
    if (depth < 2) {
      for (const k of Object.keys(o).slice(0, 40)) {
        try { if (holdsId(o[k], want, depth + 1)) return true; } catch { /* ignore */ }
      }
    }
    return false;
  };
  const betIdOf = function (btn: HTMLElement, want: string): boolean {
    let el: HTMLElement | null = btn;
    for (let k = 0; el && k < 25; k++, el = el.parentElement) {
      let c = (el as unknown as { __vueParentComponent?: unknown }).__vueParentComponent as
        | { props?: unknown; parent?: unknown } | undefined;
      for (let d = 0; c && d < 6; d++, c = c.parent as typeof c) {
        try { if (holdsId(c.props, want, 0)) return true; } catch { /* ignore */ }
      }
    }
    return false;
  };
  const enabled = function (b: HTMLButtonElement): boolean {
    return !b.disabled && !b.classList.contains('is-disabled') && b.offsetWidth > 0;
  };
  const amountOf = function (b: HTMLElement): number | null {
    const m = ((b as HTMLElement).innerText || '').replace(/,/g, '').match(/(\d+(?:\.\d+)?)/);
    return m && m[1] !== undefined ? parseFloat(m[1]) : null;
  };
  switch (method) {
    case 'count':
      return Array.from(document.querySelectorAll(BTN)).filter((b) => enabled(b as HTMLButtonElement)).length;
    case 'loginWall':
      return /log in to see your open bets/i.test(document.body?.innerText || '');
    case 'dismissIntro': {
      const x = document.querySelector('[data-op="openbet-live-stream-track-feature-intro-close-button"]');
      if (x) (x as HTMLElement).click();
      return !!x;
    }
    case 'pick': {
      Array.from(document.querySelectorAll('[data-sm-pick]')).forEach((e) => e.removeAttribute('data-sm-pick'));
      const btns = Array.from(document.querySelectorAll(BTN)) as HTMLButtonElement[];
      const b = id ? btns.find((x) => betIdOf(x, id)) : btns.find((x) => enabled(x));
      if (!b) return { found: false, total: btns.length };
      b.setAttribute('data-sm-pick', '1');
      return { found: true, enabled: enabled(b), amount: amountOf(b), total: btns.length };
    }
    case 'press': {
      const b = document.querySelector('[data-sm-pick]');
      return b ? vueClick(b as HTMLElement) : null;
    }
    case 'confirmPresent':
      return !!document.querySelector(CONFIRM_BTN);
    case 'confirm': {
      const b = document.querySelector(CONFIRM_BTN);
      return b ? vueClick(b as HTMLElement) : null;
    }
    case 'outcome':
      if (document.querySelector('button.cashout-successful-button')) return 'success';
      if (document.querySelector('[data-cms-key="try_again"]')) return 'error';
      if (document.querySelector('[data-cms-key="ok"]')) return 'success';
      return '';
    case 'dismiss': {
      const e = document.querySelector('button.cashout-successful-button')
        || document.querySelector('[data-cms-key="ok"]')
        || document.querySelector('[data-cms-key="try_again"]');
      if (e) (e as HTMLElement).click();
      return !!e;
    }
    default:
      return null;
  }
}

export interface CashHelpers {
  count(): number;
  loginWall(): boolean;
  dismissIntro(): boolean;
  pick(id?: string): { found: boolean; enabled?: boolean; amount?: number | null; total: number };
  press(): 'vue' | 'click' | null;
  confirmPresent(): boolean;
  confirm(): 'vue' | 'click' | null;
  outcome(): 'success' | 'error' | '';
  dismiss(): boolean;
}
