// Spike S-1 pane preload: sandboxed, isolated-world, no page-exposed surface.
// Captures trusted clicks only (MR-12), replays mirror-click with the echo
// guard (MR-13), and runs the fixed cash.* function set in the main world
// through contextBridge.executeInMainWorld (AD-4).
// NOTE: spike-grade code — the production preload lives in src/preload/pane.
const { contextBridge, ipcRenderer } = require('electron');

// echo-guard state lives in preload scope, never on window (MR-13).
let replaying = false;
let replayUntil = 0;
const isReplaying = () => replaying || Date.now() < replayUntil;

// Main-world fixed function set (AD-4). Constant strings only — no
// interpolated data is ever turned into code (SEC-7).
// SPIKE FINDING: executeInMainWorld's serializer fails on method-shorthand
// syntax ({ press() {} }) with "Unexpected token '{'". Use function
// expressions for every main-world fn.
const MAIN_WORLD_FNS = {
  pick: function () {
    const BTN = '[data-op="openbet__cashout_btn"]';
    const btns = [...document.querySelectorAll(BTN)];
    const b = btns.find(function (x) { return !x.disabled; });
    if (!b) return { found: false, total: btns.length };
    return { found: true, enabled: !b.disabled, total: btns.length, id: b.dataset.betId || '' };
  },
  press: function () {
    const b = document.querySelector('[data-op="openbet__cashout_btn"]');
    if (!b) return null;
    let el = b;
    while (el) {
      const c = el.__vueParentComponent;
      const ctx = c && (c.ctx || c.proxy);
      if (ctx && typeof ctx.handleClick === 'function') { ctx.handleClick(); return 'vue'; }
      el = el.parentElement;
    }
    b.click();
    return 'click';
  },
};

// Trusted-click capture: document-level capture-phase listener.
document.addEventListener('click', (e) => {
  if (!e.isTrusted) return; // MR-12: synthetic events never mirror
  if (isReplaying()) return; // echo guard
  ipcRenderer.send('smb:pane:click', { sel: cssPath(e.target), txt: '', tag: 'x' });
}, true);

// Replay endpoint (in production this arrives over smb:to-pane:*).
ipcRenderer.on('smb:to-pane:mirror-click', (_ev, m) => {
  const el = document.querySelector(m.sel);
  if (!el) return;
  replaying = true;
  try { el.click(); } finally { replaying = false; }
});

// PaneRpc: run a cash.* method in the main world.
ipcRenderer.on('smb:rpc', (_ev, { id, method }) => {
  if (method === 'hello') {
    ipcRenderer.send('smb:rpc:reply', { id, ok: true, result: 'hello' });
    return;
  }
  if (method !== 'cash.press') return;
  if (typeof contextBridge.executeInMainWorld !== 'function') {
    ipcRenderer.send('smb:rpc:reply', { id, ok: false, error: 'executeInMainWorld missing' });
    return;
  }
  try {
    // NOTE (spike finding): executeInMainWorld is SYNCHRONOUS in Electron 35
    // and returns the function's result directly.
    const result = contextBridge.executeInMainWorld({ func: MAIN_WORLD_FNS.press });
    ipcRenderer.send('smb:rpc:reply', { id, ok: true, result });
  } catch (err) {
    ipcRenderer.send('smb:rpc:reply', { id, ok: false, error: String(err) });
  }
});

function cssPath(el) {
  if (!(el instanceof Element)) return '';
  const path = [];
  let n = el;
  while (n && n.nodeType === 1 && n !== document.documentElement) {
    let s = n.tagName.toLowerCase();
    const par = n.parentElement;
    if (par) {
      const sib = [...par.children].filter((c) => c.tagName === n.tagName);
      if (sib.length > 1) s += ':nth-of-type(' + (sib.indexOf(n) + 1) + ')';
    }
    path.unshift(s);
    n = par;
  }
  return path.join('>');
}
