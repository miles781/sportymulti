// test/helpers/dom.ts — the ported legacy DOM emulation (scripts/dom.js),
// typed. Just enough surface for the pane shim: capture listeners, elements
// with matches/querySelector, input events, click handlers. Ported for
// TP-3: the shim tests run against the REAL compiled shim source.

export interface El {
  tagName: string;
  nodeType: number;
  children: El[];
  childNodes: { nodeType: number }[];
  dataset: Record<string, string>;
  value: string;
  checked: boolean;
  textContent: string;
  innerText: string;
  innerHTML: string;
  offsetParent: unknown;
  onclick: (() => void) | null;
  parentElement: El | null;
  disabled?: boolean;
  classList: { contains(c: string): boolean };
  style: Record<string, string>;
  id: string;
  __clickCount: number;
  __vueParentComponent: unknown;
  __focused: boolean;
  attrs: Record<string, string>;
  __doc: Doc;
  contains(c: unknown): boolean;
  focus(): void;
  click(): void;
  closest(sel: string): El | null;
  matches(sel: string): boolean;
  setAttribute(k: string, v: unknown): void;
  getAttribute(k: string): string | null;
  removeAttribute(k: string): void;
  remove(): void;
  dispatchEvent(ev: { type: string; target?: unknown }): void;
  querySelector(sel: string): El | null;
  querySelectorAll(sel: string): El[];
  appendChild(child: El): El;
}

export interface Doc {
  body: El;
  documentElement: El;
  scrollingElement: El;
  activeElement: El | null;
  __dispatch(target: El, type: string, ev: Record<string, unknown>): void;
  __matches(el: El, sel: string): boolean;
  __qsa(root: El | Doc, sel: string): El[];
  querySelector(sel: string): El | null;
  querySelectorAll(sel: string): El[];
  addEventListener(type: string, cb: (ev: never) => void, capture?: boolean): void;
  createElement(tag: string): El;
  __listeners(): { el: El | Doc; type: string; cb: (ev: never) => void }[];
}

let currentDoc: Doc | null = null;

export function makeElement(tag: string, attrs: Record<string, string> = {}, doc: Doc | null = null): El {
  const d = doc ?? currentDoc;
  const el = {} as El;
  Object.assign(el, {
    tagName: (tag || 'div').toUpperCase(),
    nodeType: 1,
    children: [],
    childNodes: [],
    dataset: {},
    value: '',
    checked: false,
    // textContent/innerText are installed via defineProperty after assign.
    innerHTML: '',
    innerHTML: '',
    offsetParent: { }, // visible-ish by default (truthy)
    offsetWidth: 100, // visible for the cash driver's offsetWidth > 0 check
    onclick: null,
    parentElement: null,
    id: attrs.id ?? '',
    __clickCount: 0,
    __vueParentComponent: null,
    __focused: false,
    attrs: {} as Record<string, string>,
    classList: { contains: (c: string): boolean => (attrs.class ?? '').split(/\s+/).includes(c) },
    style: {},
    contains(c: unknown): boolean {
      return c === el || el.children.some((x) => x.contains(c));
    },
    focus(): void { el.__focused = true; (el.__doc as Doc).activeElement = el; },
    click(): void {
      el.__clickCount++;
      if (el.onclick) el.onclick();
      (el.__doc as Doc).__dispatch(el, 'click', { target: el });
    },
    closest(sel: string): El | null {
      let n: El | null = el;
      while (n) { if (n.matches(sel)) return n; n = n.parentElement; }
      return null;
    },
    matches(sel: string): boolean {
      return (el.__doc as Doc).__matches(el, sel);
    },
    setAttribute(k: string, v: unknown): void { el.attrs[k] = String(v); },
    getAttribute(k: string): string | null { return el.attrs[k] === undefined ? null : el.attrs[k]; },
    removeAttribute(k: string): void { delete el.attrs[k]; },
    remove(): void {
      const p = el.parentElement;
      if (p) p.children = p.children.filter((c) => c !== el);
    },
    dispatchEvent(ev: { type: string; target?: unknown }): void {
      if (ev.type === 'input' || ev.type === 'change' || ev.type === 'load') {
        (el.__doc as Doc).__dispatch(el, ev.type, { target: el });
      }
    },
    querySelector(sel: string): El | null { return (el.__doc as Doc).__qsa(el, sel)[0] ?? null; },
    querySelectorAll(sel: string): El[] { return (el.__doc as Doc).__qsa(el, sel); },
    appendChild(child: El): El {
      child.parentElement = el;
      el.children.push(child);
      el.childNodes = el.children.map((c) => ({ nodeType: c.nodeType }));
      return child;
    },
  } as El);
  // Object.assign copies VALUES, not accessors: install them explicitly.
  Object.defineProperty(el, 'textContent', {
    enumerable: true, configurable: true,
    get: (): string => (el as unknown as { __tc: string }).__tc ?? '',
    set: (v: string): void => { (el as unknown as { __tc: string }).__tc = v; },
  });
  Object.defineProperty(el, 'innerText', {
    enumerable: true, configurable: true,
    get: (): string => (el as unknown as { __tc: string }).__tc ?? '',
    set: (v: string): void => { (el as unknown as { __tc: string }).__tc = v; },
  });
  el.__doc = d as unknown as Doc;
  for (const [k, v] of Object.entries(attrs)) {
    if (['type', 'name', 'id', 'placeholder', 'maxlength', 'autocomplete', 'class', 'data-op', 'data-cms-key', 'role'].includes(k)) {
      el.attrs[k] = String(v);
    }
  }
  // keep textContent in sync when tests set it: emulated via property writes
  return el;
}

export function append(parent: El, child: El): El {
  // Rebind the child to the parent's owning document. makeElement binds
  // bare elements to the most recent createDOM() (legacy dom.js semantics),
  // which is wrong when several envs exist; append is where the element
  // actually joins a tree.
  if (parent.__doc && child.__doc !== parent.__doc) child.__doc = parent.__doc;
  return parent.appendChild(child);
}

// ---- selector engine: the subset the shim uses (ported from dom.js) --------
import { parseSel, attrMatch, matchComplex, matchPart, matchGroup, parseOne }
  from './sel-engine';

export function createDOM(): { document: Doc; body: El; makeElement: (t: string, a?: Record<string, string>) => El; append: typeof append } {
  const listeners: { el: El | Doc; type: string; cb: (ev: never) => void; capture: boolean }[] = [];
  // NOTE: bind body/html to THIS document. makeElement binds to `currentDoc`,
  // which still points at the previous env here — so build the doc shell
  // FIRST, set currentDoc, then create body/html so they own the right doc.
  const body = makeElement('body', {}, null as unknown as Doc);
  const docElement = makeElement('html', {}, null as unknown as Doc);
  body.parentElement = docElement;

  const document: Doc = {
    body,
    documentElement: docElement,
    scrollingElement: docElement,
    activeElement: null,
    __dispatch(target: El, type: string, ev: Record<string, unknown>): void {
      const path: unknown[] = [];
      let n: El | null = target;
      while (n) { path.unshift(n); n = n.parentElement; }
      for (const l of listeners) {
        if (l.type !== type) continue;
        if (l.el === (document as unknown as El)) {
          (l.cb as (e: Record<string, unknown>) => void)(Object.assign({ type }, ev));
        } else if (path.includes(l.el)) {
          (l.cb as (e: Record<string, unknown>) => void)(Object.assign({ type }, ev));
        }
      }
    },
    __matches(el: El, sel: string): boolean { return matchGroup(el as never, sel); },
    __qsa(root: El | Doc, sel: string): El[] {
      const out: El[] = [];
      const walk = (node: El): void => {
        for (const c of node.children) {
          if (matchGroup(c as never, sel)) out.push(c);
          walk(c);
        }
      };
      if (root === (document as unknown as El)) { walk(body); walk(docElement); }
      else walk(root as El);
      return out;
    },
    querySelector(sel: string): El | null { return this.__qsa(document as unknown as El, sel)[0] ?? null; },
    querySelectorAll(sel: string): El[] { return this.__qsa(document as unknown as El, sel); },
    addEventListener(type: string, cb: (ev: never) => void, capture = false): void {
      listeners.push({ el: document as unknown as El, type, cb, capture });
    },
    createElement(tag: string): El { return makeElement(tag, {}, document); },
    __listeners(): never { return listeners as never; },
  };
  body.__doc = document;
  docElement.__doc = document;
  currentDoc = document;
  return { document, body, makeElement: (t, a) => makeElement(t, a ?? {}, document), append };}

// Re-export the engine bits the tests poke at directly (if needed).
export { parseSel, attrMatch, matchComplex, matchPart, matchGroup, parseOne };
