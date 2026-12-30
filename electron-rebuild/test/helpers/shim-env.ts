// test/helpers/shim-env.ts — the ported makeEnv harness (shim_test.js:22-90),
// adapted to drive the REAL compiled shim (src/shared/pure/shim-core.ts)
// instead of a string-eval'd blob (TP-3 / T1).
import { createDOM, makeElement, append, type El, type Doc } from './dom';
import { installPaneShim, type PaneShimHandles } from '../../src/shared/pure/shim-core';

export interface Posted { ch: string; args: unknown[] }
export interface Env {
  win: Record<string, unknown>;
  document: Doc;
  body: El;
  posted: Posted[];
  handles: PaneShimHandles;
  fire(type: string, ev: Record<string, unknown>): void;
  fireInput(el: El): void;
  fireClick(el: El): void;
  fireLoad(el?: El): void;
  dispose(): void;
}

export function makeEnv(opts: { url?: string; trusted?: boolean; timers?: boolean } = {}): Env {
  const { document, body } = createDOM();
  const posted: Posted[] = [];
  const listeners: { type: string; cb: (ev: Record<string, unknown>) => void }[] = [];
  const url = opts.url ?? 'https://www.sportybet.com/ng/m/';
  const trusted = opts.trusted ?? true;

  const win: Record<string, unknown> = {
    document,
    location: { href: url },
    history: { pushState: (): void => {}, replaceState: (): void => {} },
    performance: { timeOrigin: 0, now: (): number => 0 },
    addEventListener: (t: string, cb: (ev: Record<string, unknown>) => void): void => {
      listeners.push({ type: t, cb });
    },
    setInterval: (): number => 0, // no recurring timers in tests unless asked
    clearInterval: (): void => {},
    scrollY: 0,
    scrollTo: (): void => {},
    open: (): null => null,
    __smPanel: undefined,
  };
  win.top = win; // top-level frame (MR-1)
  win.window = win;

  const handles = installPaneShim(
    win as never,
    document as never,
    (ch, args) => { try { posted.push({ ch, args }); } catch { /* ignore */ } },
    opts.timers
      ? { setInterval: ((): number => 0) as never, clearInterval: (): void => {} }
      : {
          // Default: no timers — tests drive scan/report explicitly.
          setInterval: ((): number => 0) as never,
          clearInterval: (): void => {},
        },
  );

  document.addEventListener = ((type: string, cb: (ev: never) => void): void => {
    listeners.push({ type, cb: cb as (ev: Record<string, unknown>) => void });
  }) as Doc['addEventListener'];

  const fire = (type: string, ev: Record<string, unknown>): void => {
    for (const l of listeners) {
      if (l.type === type) l.cb(Object.assign({ type, isTrusted: trusted }, ev));
    }
    if (ev.target) {
      document.__dispatch(ev.target as El, type, Object.assign({ type, isTrusted: trusted }, ev));
    }
  };

  return {
    win,
    document,
    body,
    posted,
    handles,
    fire,
    fireInput(el) { fire('input', { target: el }); },
    fireClick(el) { fire('click', { target: el }); },
    fireLoad(el) { fire('load', { target: el ?? body }); },
    dispose() { handles.dispose(); },
  };
}

// ---- CASH helpers under test (shim_test.js:314-322) ---------------------------
// The cash driver is serialized into the page's main world in production
// (executeInMainWorld evaluates the factory there, where `document` is the
// page global). Tests reproduce those semantics: evaluate the FACTORY SOURCE
// with the emulated document in scope. Same source, same evaluation shape.
import { createCashHelpers } from '../../src/shared/pure/shim-cash';

export function installCash(env: Env): void {
  const src = createCashHelpers.toString();
  // Evaluate exactly like executeInMainWorld would: factory source + page
  // globals in scope. `document` shadows the test file's import.
   
  // executeInMainWorld's serialization semantics (TP-3)
  const cash = new Function('document', `"use strict"; return (${src})()`)(env.document);
  (env.win as Record<string, unknown>).__smCash = cash;
}

export { makeElement, append };
