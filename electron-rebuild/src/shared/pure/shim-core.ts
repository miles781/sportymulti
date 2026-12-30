// src/shared/pure/shim-core.ts — the pane-preload behavior, extracted as a
// PURE module so the ported shim tests can run it in a DOM emulation
// (TP-3: "Preload and main-world helpers are real source files, compiled,
// and imported directly by tests" — T1).
//
// This is the Electron port of legacy coreShimJS (panelscript.go:143-411)
// with the [Fix] requirements applied:
//   MR-12  isTrusted check on capture (was: page could call __smPost)
//   MR-13  echo guard in preload scope, never on window
//   MR-11  stakeable uses stakeSel config, not any input[maxlength]
//   PF-7   auto-confirm scoped to betslip or configured selector
//   PF-9   timers only while the pref is on; betslip heartbeat 5 s
//   BT-8   posts go through the injected post() (ipcRenderer in prod)
//
// The module exports installPaneShim(win, doc, post, opts) where:
//   win   - window-like object (top, performance, location, addEventListener)
//   doc   - document-like (querySelector, querySelectorAll, addEventListener)
//   post  - (channel, payload) => void  — the transport (ipcRenderer.send)
//   opts  - { stakeSel?, confirmSel?, oddsSel?, slipSel? } selector overrides
// It returns handles the tests (and the preload) drive: recv, fill, etc.

export const CRED_SEL = 'input[type="password"],input[type="tel"],'
  + 'input[autocomplete*="one-time-code" i],input[autocomplete*="otp" i],'
  + 'input[name*="otp" i],input[id*="otp" i],input[placeholder*="otp" i],'
  + 'input[name*="code" i],input[id*="code" i],input[placeholder*="code" i],'
  + 'input[maxlength="11"],input[name*="phone" i],input[id*="phone" i],'
  + 'input[placeholder*="phone" i]';

export const DEFAULT_STAKE_SEL = 'input[placeholder*="stake" i], input[id*="stake" i]';
// MR-11 [Fix]: the default stake selector is the betslip stake input only —
// any input[maxlength] no longer matches (B8). Config stakeSel overrides.

export interface Prefs {
  autoAcceptOdds: boolean;
  autoConfirm: boolean;
  rebet: boolean;
  rebetStake: number;
}

export interface ShimOptions {
  stakeSel?: string;
  confirmSel?: string;
  oddsSel?: string;
  slipSel?: string;
  /** Timers: tests pass a manual clock; production uses real setInterval. */
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (h: unknown) => void;
}

export interface PaneShimHandles {
  /** Deliver a host->pane message (mirror-click / sm-scroll / mirror-stake / sm-prefs). */
  recv(ch: string, args: unknown[]): void;
  /** Fill (login.fill RPC target). Returns 'ok' | 'no-form'. */
  fill(phone: string, pass: string): 'ok' | 'no-form';
  /** __smBetanoWatch (betano.watch RPC target). */
  betanoWatch(sel: string): void;
  /** __smTriggerGoal (goal.trigger RPC target). */
  triggerGoal(sel: string): 'clicked' | 'no-btn';
  /** pane-betslip count scan (PF-6). */
  slipCount(): number;
  /** current prefs (sm-prefs receiver). */
  getPrefs(): Prefs;
  /** stop all timers. */
  dispose(): void;
  /** test hook: is the echo guard active? */
  isReplaying(): boolean;
}

export function installPaneShim(
  win: WindowLike,
  doc: DocumentLike,
  post: (ch: string, args: unknown[]) => void,
  opts: ShimOptions = {},
): PaneShimHandles {
  // MR-13: echo guard lives here in module scope, never on window.
  let replaying = false;
  let replayUntil = 0;
  const isReplaying = (): boolean => replaying || Date.now() < replayUntil;

  const T = (): number => win.performance.timeOrigin + win.performance.now();
  const STAKE_SEL = opts.stakeSel || DEFAULT_STAKE_SEL;
  const CONFIRM_SEL = opts.confirmSel || '';
  const ODDS_SEL = opts.oddsSel
    || '[data-op*="odds" i][class*="check" i], input[type="checkbox"][id*="odds" i], [class*="accept"][class*="odds"]';
  const SLIP_SEL = opts.slipSel
    || '[data-op*="slip" i] [class*="badge"], [class*="betslip" i] [class*="badge"], [data-op*="slip" i] [class*="count"], [class*="slip" i] [class*="count"]';
  // PF-7 [Fix]: auto-confirm default is scoped to the betslip container or
  // data-cms-key="ok" — never a page-wide button[class*="confirm"] (B9).
  const CONFIRM_DEFAULT = '[data-cms-key="ok"], [data-op*="slip" i] button[data-op*="confirm" i]:not([data-op="open_bets__cashout_confirm"]), [class*="betslip" i] button[class*="confirm"]';
  const CONFIRM_ALL = CONFIRM_SEL || CONFIRM_DEFAULT;

  const timers = new Set<unknown>();
  const setInterval = opts.setInterval
    ?? ((fn: () => void, ms: number): unknown =>
      (win.setInterval ?? ((f: () => void): number => { void f; return 0; }))(fn, ms));
  const clearInterval = opts.clearInterval
    ?? ((h: unknown): void => (win.clearInterval ?? ((): void => {}))(h as number));
  const every = (ms: number, fn: () => void): void => {
    const h = setInterval(fn, ms);
    timers.add(h);
  };

  const matches = (el: unknown, sel: string): boolean =>
    !!el && typeof (el as ElLike).matches === 'function' && (el as ElLike).matches(sel);

  /** MR-11: stakeable = matches the stake selector AND not a credential field. */
  const stakeable = (t: ElLike): boolean => matches(t, STAKE_SEL) && !matches(t, CRED_SEL);

  // Unique anchored selector (panelscript.go:198-210).
  const cssPath = (el: unknown): string => {
    if (!el || (el as ElLike).nodeType !== 1) return '';
    const path: string[] = [];
    let n = el as ElLike;
    while (n && n.nodeType === 1 && n !== doc.documentElement) {
      const tag = String(n.tagName).toLowerCase();
      if (n.id && /^[A-Za-z][\w-]*$/.test(n.id)
        && doc.querySelectorAll('#' + n.id).length === 1) {
        path.unshift(tag + '#' + n.id);
        break;
      }
      const par = n.parentElement;
      if (par) {
        const sib = [...(par.children ?? [])].filter((c) => c.tagName === n.tagName);
        if (sib.length > 1) path.unshift(`${tag}:nth-of-type(${sib.indexOf(n) + 1})`);
        else path.unshift(tag);
      } else {
        path.unshift(tag);
      }
      n = par as ElLike;
    }
    return path.join('>');
  };

  // Framework-safe value set (panelscript.go:215-220).
  const setVal = (el: ElLike, v: string): void => {
    const proto = Object.getPrototypeOf(el) as { value?: string } | null;
    const d = proto ? Object.getOwnPropertyDescriptor(proto, 'value') : undefined;
    if (d && d.set) d.set.call(el, v);
    else el.value = v;
    // Real DOM needs Event instances; the emulated DOM accepts plain objects.
    const mk = (t: string): unknown =>
      typeof Event === 'function' ? new Event(t, { bubbles: true }) : { type: t, bubbles: true };
    el.dispatchEvent?.(mk('input') as never);
    el.dispatchEvent?.(mk('change') as never);
  };

  // ---- capture (MR-1: top frame only — the preload only runs in the top
  // frame's isolated world; MR-12: isTrusted required) --------------------------
  const onClick = (e: EventLike): void => {
    if (replaying) return;
    if (win.top !== win) return; // MR-1: top frame only
    if (e.isTrusted === false) return; // MR-12
    const t = e.target as ElLike | null;
    if (!t || !t.closest) return;
    try {
      let targetEl: ElLike = t;
      try { targetEl = (t.closest(INTERACTIVE_SEL) as ElLike | null) ?? t; } catch { t = raw; }
      post('pane-click', [{
        sel: cssPath(targetEl),
        alt: stableSel(targetEl),
        txt: ((targetEl.textContent || '') as string).trim().slice(0, 40),
        tag: String(targetEl.tagName).toLowerCase(),
        ts: T(), // LT-1: epoch-based high-resolution stamp
      }]);
    } catch { /* never let capture throw */ }
  };

  let lastScroll = 0;
  const onScroll = (e: EventLike): void => {
    if (isReplaying()) return; // was: if (replaying) return;  (the 250 ms window must be honored)
    if (win.top !== win) return;
    if (e.isTrusted === false) return; // MR-12
    const now = Date.now();
    if (now - lastScroll < 80) return; // MR-6: throttle 80 ms
    const t = e.target as ElLike | null;
    const top = (t === (doc as unknown as ElLike) || t === doc.body || t === doc.documentElement)
      ? win.scrollY
      : ((t && t.scrollTop) || 0);
    const sel = (t && t.nodeType === 1 && t !== doc.body && t !== doc.documentElement)
      ? cssPath(t) : '';
    try {
      post('pane-scroll', [{ sel, top }]);
    } catch { /* ignore */ }
  };

  const onInput = (e: EventLike): void => {
    if (replaying) return;
    if (win.top !== win) return;
    if (e.isTrusted === false) return; // MR-12
    const t = e.target as ElLike | null;
    if (!t || !t.matches) return;
    if (stakeable(t)) {
      try {
        post('pane-stake', [{ sel: cssPath(t), value: t.value, ts: T() }]);
      } catch { /* ignore */ }
    }
  };

  doc.addEventListener('click', onClick as EventListener, true);
  doc.addEventListener('scroll', onScroll as EventListener, true);
  doc.addEventListener('input', onInput as EventListener, true);

  // ---- prefs store (PF-1, PF-9) ----------------------------------------------
  let prefs: Prefs = { autoAcceptOdds: false, autoConfirm: false, rebet: false, rebetStake: 0 };
  let rebetTimer: unknown = null;
  let autoTimer: unknown = null;

  const stakeEl = (): ElLike | null => {
    const el = doc.querySelector?.(STAKE_SEL);
    return el && stakeable(el as ElLike) ? (el as ElLike) : null;
  };

  const stopTimers = (): void => {
    if (rebetTimer !== null) { clearInterval(rebetTimer); rebetTimer = null; }
    if (autoTimer !== null) { clearInterval(autoTimer); autoTimer = null; }
  };

  const applyPrefs = (p: Partial<Prefs>): void => {
    prefs = { ...prefs, ...p };
    // PF-9: timers exist only while their pref is on.
    stopTimers();
    if (prefs.rebet && prefs.rebetStake > 0) {
      rebetTimer = setInterval((): void => {
        const el = stakeEl();
        if (el && el.value !== String(prefs.rebetStake) && doc.activeElement !== el) {
          replaying = true;
          try { setVal(el, String(prefs.rebetStake)); } finally { replaying = false; }
        }
      }, 800);
      timers.add(rebetTimer);
    }
    if (prefs.autoAcceptOdds || prefs.autoConfirm) {
      autoTimer = setInterval((): void => {
        try {
          if (prefs.autoAcceptOdds) {
            const t = doc.querySelector(ODDS_SEL) as ElLike | null;
            if (t && !((t as unknown as { checked?: boolean }).checked) && t.offsetParent) {
              replaying = true;
              try { t.click?.(); } finally { replaying = false; }
            }
          }
          if (prefs.autoConfirm) {
            const c = doc.querySelector(CONFIRM_ALL) as (ElLike & { dataset: Record<string, string> }) | null;
            if (c && c.offsetParent && !c.dataset.__smDone) {
              c.dataset.__smDone = '1';
              replaying = true;
              try { c.click?.(); } finally { replaying = false; }
            }
          }
        } catch { /* ignore */ }
      }, 1200);
      timers.add(autoTimer);
    }
  };

  // ---- betslip count (PF-6, PF-9: heartbeat 5 s + on-change) -------------------
  const slipCount = (): number => {
    for (const el of doc.querySelectorAll(SLIP_SEL)) {
      const n = ((el as ElLike).textContent || '').match(/\d+/);
      if (n) return parseInt(n[0] ?? '0', 10);
    }
    return 0;
  };
  const repSlip = (): void => {
    try { post('pane-betslip', [{ count: slipCount() }]); } catch { /* ignore */ }
  };
  every(5000, repSlip); // PF-9 heartbeat

  // ---- recv: host -> pane ------------------------------------------------------
  const listeners: Record<string, ((...a: never[]) => void)[]> = {};
  const recv = (ch: string, args: unknown[]): void => {
    const r = T();
    for (const f of listeners[ch] || []) {
      try { (f as (a?: unknown) => void)(...args); } catch { /* ignore */ }
    }
    // LT-2: a pane replaying a stamped click reports recv/exec deltas.
    const m = args && args[0] as { ts?: number } | undefined;
    if (ch === 'mirror-click' && m && typeof m.ts === 'number') {
      try { post('sm-latency', [{ recv: r - m.ts, exec: T() - m.ts }]); } catch { /* ignore */ }
    }
  };

  listeners['mirror-click'] = [(m?: Msg): void => {
    if (!m) return;
    let el: ElLike | null = tryQuery(m.alt) ?? tryQuery(m.sel);
    if (!el && m.txt) { // MR-5: text fallback (same tag, same text, <3 children)
      el = [...doc.querySelectorAll(m.tag || '*')].find((x) =>
        (((x as ElLike).textContent || '')).trim().slice(0, 40) === m.txt
        && ((x as ElLike).children || []).length < 3) as ElLike | undefined ?? null;
    }
    if (!el) { try { post('mirror-miss', [{ kind: 'click', sel: m.sel ?? '' }]); } catch { /* ignore */ } return; } // C10
    replaying = true;
    try { el.click?.(); } finally { replaying = false; }
  }];

  listeners['sm-scroll'] = [(m?: { sel?: string; top?: number }): void => {
    if (!m) return;
    const el = m.sel ? doc.querySelector(m.sel) : null;
    const cur = el ? ((el as ElLike).scrollTop ?? 0) : win.scrollY;
    if (Math.abs(cur - (m.top || 0)) < 2) return; // MR-6: ignore <2px
    replaying = true;
    replayUntil = Date.now() + 250; // MR-6: 250 ms replay window
    try {
      if (el) (el as ElLike).scrollTop = m.top || 0;
      else win.scrollTo(0, m.top || 0);
    } finally { replaying = false; }
  }];

  listeners['mirror-stake'] = [(m?: { sel?: string; value?: string }): void => {
    if (!m || !m.sel) return;
    const el = doc.querySelector(m.sel) as ElLike | null;
    if (!el || el.value === m.value || !stakeable(el)) return;
    replaying = true;
    try { setVal(el, String(m.value)); } finally { replaying = false; }
  }];

  listeners['sm-prefs'] = [(p?: Partial<Prefs>): void => {
    applyPrefs(p || {});
  }];

  // ---- Fill (login.fill, LF-1/LF-2) ----------------------------------------------
  const fill = (phone: string, pass: string): 'ok' | 'no-form' => {
    const tel = doc.querySelector(
      'input[type="tel"], input[name*="phone" i], input[placeholder*="phone" i],'
      + ' input[id*="phone" i], input[maxlength="11"]:not([id*="stake" i]):not([name*="stake" i]):not([placeholder*="stake" i])',
    ) as ElLike | null;
    const pw = doc.querySelector(
      'input[type="password"], input[placeholder*="pass" i], input[id*="pass" i], input[name*="pass" i]',
    ) as ElLike | null;
    if (!tel || !pw) return 'no-form';
    replaying = true; // LF-2: Fill never mirrors
    try {
      tel.focus?.();
      setVal(tel, String(phone));
      pw.focus?.();
      setVal(pw, String(pass));
    } finally { replaying = false; }
    return 'ok'; // LF-1: never submits
  };

  // ---- Betano watcher (BT-3) --------------------------------------------------------
  const betanoWatch = (sel: string): void => {
    if (betanoOn) return;
    betanoOn = true;
    let cached: ElLike | null = null;
    const scoreEl = (): ElLike | null => {
      if (cached && doc.body.contains?.(cached as unknown as ElLike)) return cached;
      if (sel) {
        const e = doc.querySelector(sel) as ElLike | null;
        if (e) { cached = e; return e; }
      }
      // Text-scan fallback: first of ≤4000 elements shaped N - N / N:N.
      const all = doc.body?.querySelectorAll ? doc.body.querySelectorAll('*') : [];
      const lim = Math.min(all.length, 4000);
      for (let i = 0; i < lim; i++) {
        const e = all[i] as ElLike;
        const t = ((e.textContent || '')).trim();
        if (/^\d+\s*[-:]\s*\d+$/.test(t) && (e.children || []).length <= 2) {
          cached = e;
          return e;
        }
      }
      return null;
    };
    const total = (): number | null => {
      const e = scoreEl();
      if (!e) return null;
      const nums = (((e.textContent || '')).match(/[0-9]+/g) || []).map(Number);
      return nums.reduce((a: number, b: number) => a + b, 0);
    };
    let last = total();
    every(600, (): void => {
      const cur = total();
      if (cur === null) { cached = null; return; }
      if (last !== null && cur !== null && cur > last) {
        try { post('betano-goal', [{ total: cur, from: last, ts: Date.now() }]); } catch { /* ignore */ }
      }
      last = cur;
    });
  };
  let betanoOn = false;

  // ---- Goal trigger (BT-5) -------------------------------------------------------------
  const triggerGoal = (sel: string): 'clicked' | 'no-btn' => {
    const cands: ElLike[] = sel
      ? [...doc.querySelectorAll(sel)] as ElLike[]
      : ([...doc.querySelectorAll('button, [role="button"]')] as ElLike[]).filter((b) =>
          /place bet|bet now|confirm|stake now|place\b/i.test((b.textContent || '')));
    if (!cands.length) return 'no-btn';
    replaying = true; // BT-5: guarded — no double-fire via mirroring
    try { cands[0]?.click?.(); } finally { replaying = false; }
    return 'clicked';
  };

  return {
    recv,
    fill,
    betanoWatch,
    triggerGoal,
    slipCount,
    getPrefs: () => prefs,
    isReplaying,
    dispose(): void {
      stopTimers();
      for (const h of timers) clearInterval(h);
      timers.clear();
    },
  };
}

export interface ElLike {
  nodeType?: number;
  tagName: string;
  id?: string;
  children?: ElLike[];
  childNodes?: { nodeType: number }[];
  value?: string;
  checked?: boolean;
  textContent?: string;
  innerText?: string;
  scrollTop?: number;
  offsetParent?: unknown;
  dataset?: Record<string, string>;
  attrs?: Record<string, unknown>;
  parentElement?: ElLike | null;
  focus?(): void;
  click?(): void;
  matches(sel: string): boolean;
  closest?(sel: string): ElLike | null;
  contains?(c: unknown): boolean;
  dispatchEvent?(ev: { type: string; bubbles?: boolean }): void;
  querySelector?(sel: string): ElLike | null;
  querySelectorAll?(sel: string): ElLike[];
  setAttribute?(k: string, v: unknown): void;
  getAttribute?(k: string): string | null;
  removeAttribute?(k: string): void;
  remove?(): void;
}

export interface DocumentLike {
  body: ElLike;
  documentElement: ElLike;
  activeElement: unknown;
  querySelector(sel: string): ElLike | null;
  querySelectorAll(sel: string): ElLike[];
  addEventListener(type: string, cb: (ev: never) => void, capture?: boolean): void;
}

export interface WindowLike {
  top: unknown;
  performance: { timeOrigin: number; now(): number };
  scrollY: number;
  scrollTo(x: number, y: number): void;
  setInterval?(fn: () => void, ms: number): unknown;
  clearInterval?(h: unknown): void;
  location?: { href: string };
  open?(u?: string): unknown;
}

// Controls we prefer to address (nearest interactive ancestor of the raw click target).
const INTERACTIVE_SEL = 'button,a[href],[role="button"],[role="tab"],[role="link"],[role="menuitem"],'
  + '[data-op],[data-cms-key],label,select,summary';
const STABLE_ATTRS = ['data-op', 'data-cms-key', 'data-testid', 'data-test', 'aria-label', 'name', 'id'];

/** Attribute-based selector that matches exactly one element, or ''. Values restricted to a safe charset. */
const stableSel = (el: ElLike): string => {
  const tag = String(el.tagName).toLowerCase();
  for (const a of STABLE_ATTRS) {
    const v = el.getAttribute?.(a);
    if (!v || !/^[\w .,:+-]{1,80}$/.test(v)) continue;
    const s = `${tag}[${a}="${v}"]`;
    try { if (doc.querySelectorAll(s).length === 1) return s; } catch { /* invalid selector */ }
  }
  return '';
};

const tryQuery = (s?: string): ElLike | null => {
  if (!s) return null;
  try { return doc.querySelector(s) as ElLike | null; } catch { return null }
};
interface EventLike { target?: unknown; isTrusted?: boolean }
