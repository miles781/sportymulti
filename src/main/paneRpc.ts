// src/main/paneRpc.ts — typed request/response to one pane (4.5, EL-12).
// Fixes B6: ids come from one atomic counter (main is single-threaded, but
// the counter is the single source). Timeout default 4 s (legacy eval
// timeout, panelscript.go:61).

import { ipcMain, type IpcMainEvent, type WebContents } from 'electron';

let seq = 0;

export interface PaneRpc {
  call<T>(method: string, args?: Record<string, unknown>): Promise<T>;
  dispose(): void;
}

export function paneRpcFor(wc: WebContents, timeoutMs = 4000): PaneRpc {
  const wcId = wc.id;
  const pending = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();

  const onReply = (msg: { id?: string; ok?: boolean; result?: unknown; error?: unknown }): void => {
    if (!msg || typeof msg.id !== 'string') return;
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    clearTimeout(p.timer);
    if (msg.ok) p.resolve(msg.result);
    else p.reject(new Error(String(msg.error ?? 'rpc error')));
  };

  // Electron 35: ipcRenderer.send arrives on ipcMain, NOT on webContents.on
  // (verified in the integration probes). One listener per rpc instance,
  // filtered by sender id.
  const onIpc = (ev: IpcMainEvent, msg: unknown): void => {
    if (ev.sender.id !== wcId) return;
    onReply(msg as { id?: string; ok?: boolean; result?: unknown; error?: unknown });
  };
  ipcMain.on('smb:rpc:reply', onIpc);

  return {
    call<T>(method: string, args?: Record<string, unknown>): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        const id = 'rpc-' + (++seq).toString(36);
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error('eval timeout'));
        }, timeoutMs);
        pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
        wc.send('smb:rpc', { id, method, args: args ?? {} });
      });
    },
    dispose(): void {
      for (const [, p] of pending) {
        clearTimeout(p.timer);
        p.reject(new Error('pane gone'));
      }
      pending.clear();
      ipcMain.removeListener('smb:rpc:reply', onIpc);
    },
  };
}
