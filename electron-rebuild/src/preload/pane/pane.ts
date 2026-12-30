// src/preload/pane/pane.ts — the pane preload (AD-3, SEC-8, TP-3).
// Sandboxed isolated world. Exposes NOTHING to the page. Talks to main via
// ipcRenderer only. Page-JS access (cash.*, betano DOM) goes through
// contextBridge.executeInMainWorld with a FIXED function set (AD-4, SEC-7).
//
// The shim behavior is imported from src/shared/pure/shim-core.ts and the
// cash driver from src/shared/pure/shim-cash.ts, so the ported shim tests
// exercise the exact production logic (T1 / TP-3).

import { contextBridge, ipcRenderer } from 'electron';
import { installPaneShim, DEFAULT_STAKE_SEL, type PaneShimHandles } from '../../shared/pure/shim-core';
import { cashDriver } from '../../shared/pure/shim-cash';

// ---- the shim -----------------------------------------------------------------
let stakeSel: string = DEFAULT_STAKE_SEL;
let shim: PaneShimHandles = install();

// TRD 4.4 channel names for the legacy shim's internal channel strings.
const CH_MAP: Record<string, string> = {
  'pane-click': 'smb:pane:click',
  'pane-scroll': 'smb:pane:scroll',
  'pane-stake': 'smb:pane:stake',
  'sm-latency': 'smb:pane:latency',
  'pane-betslip': 'smb:pane:betslip',
  'betano-goal': 'smb:pane:betanoGoal',
  'mirror-miss': 'smb:pane:mirrorMiss',
};

function install(): PaneShimHandles {
  return installPaneShim(
    window as never, // WindowLike
    document as never, // DocumentLike
    (ch, args) => { ipcRenderer.send(CH_MAP[ch] ?? ('smb:pane:' + ch), args[0]); },
    { stakeSel },
  );
}

// PF-10: a selector override rebuilds the shim's selectors. Reinstalling is
// the simplest correct approach: the shim is stateless apart from timers.
ipcRenderer.on('smb:to-pane:prefs', (_ev, p) => {
  const prefs = p && {
    autoAcceptOdds: !!p.autoAcceptOdds,
    autoConfirm: !!p.autoConfirm,
    rebet: !!p.rebet,
    rebetStake: Number(p.rebetStake) || 0,
  };
  if (p && typeof p.stakeSel === 'string' && p.stakeSel && p.stakeSel !== stakeSel) {
    stakeSel = p.stakeSel;
    shim.dispose();
    shim = install();
  }
  shim.recv('sm-prefs', [prefs]);
});

// ---- host -> pane events -------------------------------------------------------
ipcRenderer.on('smb:to-pane:mirror-click', (_ev, m) => shim.recv('mirror-click', [m]));
ipcRenderer.on('smb:to-pane:mirror-scroll', (_ev, m) => shim.recv('sm-scroll', [m]));
ipcRenderer.on('smb:to-pane:mirror-stake', (_ev, m) => shim.recv('mirror-stake', [m]));

// ---- RPC (4.5) -------------------------------------------------------------------
// The fixed main-world function set. executeInMainWorld serializes it as a
// constant function — no data ever becomes code (SEC-7). It is SYNCHRONOUS
// in Electron 35 (spike S-1 finding 2).
interface RpcMsg { id?: string; method?: string; args?: Record<string, unknown> }
const reply = (id: string, ok: boolean, payload: unknown): void => {
  ipcRenderer.send('smb:rpc:reply', { id, ok, ...(ok ? { result: payload } : { error: payload }) });
};

ipcRenderer.on('smb:rpc', (_ev, msg: RpcMsg) => {
  const id = msg && typeof msg.id === 'string' ? msg.id : '';
  const method = msg && typeof msg.method === 'string' ? msg.method : '';
  if (!id || !method) return;
  try {
    switch (method) {
      case 'login.fill':
        // SEC-9: values arrive from main over IPC, stay in preload scope,
        // are typed into the form by the isolated world, never exposed.
        reply(id, true, shim.fill(String(msg.args?.phone ?? ''), String(msg.args?.pass ?? '')));
        return;
      case 'betano.watch':
        shim.betanoWatch(typeof msg.args?.sel === 'string' ? msg.args.sel : '');
        reply(id, true, {});
        return;
      case 'goal.trigger':
        reply(id, true, shim.triggerGoal(typeof msg.args?.sel === 'string' ? msg.args.sel : ''));
        return;
      default: {
        // cash.* run in the page's main world (needs __vueParentComponent).
        // cashDriver is a single SELF-CONTAINED function: executeInMainWorld
        // serializes exactly it — no closure can be lost (SEC-7, spike finding).
        if (!method.startsWith('cash.')) {
          reply(id, false, `unknown method: ${method}`);
          return;
        }
        const result = contextBridge.executeInMainWorld({
          func: cashDriver,
          args: [method.slice('cash.'.length),
            method === 'cash.pick' ? String(msg.args?.id ?? '') : undefined],
        });
        reply(id, true, result);
      }
    }
  } catch (e) {
    reply(id, false, String(e));
  }
});

// ---- UI-1: hello confirms the preload ran (EL-8) ------------------------------
ipcRenderer.send('smb:pane:hello', { version: 1 });

// No contextBridge exposure at all (SEC-8 / AD-3).
void contextBridge;
