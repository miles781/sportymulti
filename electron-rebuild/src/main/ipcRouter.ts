// src/main/ipcRouter.ts — every ipcMain handler checks sender, frame origin
// and payload schema (IPC-1, IPC-2, SEC-3, B12). One place, not per-handler.
//
// Shell channels accept only the registered shell webContents with
// senderFrame.url starting app://shell/ (IPC-1). Pane channels accept only
// webContents registered as panes, main frame only (IPC-2).

import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent, type WebContents } from 'electron';
import { err, type Result } from '../shared/ipc';

export type IpcErrCode = 'forbidden' | 'invalid' | 'not_found' | 'error';

export class IpcRouter {
  private shellSenders = new Set<number>();
  private paneSenders = new Map<number, string>(); // webContents.id -> label

  registerShell(wc: WebContents): void {
    this.shellSenders.add(wc.id);
    wc.once('destroyed', () => this.shellSenders.delete(wc.id));
  }

  registerPane(wc: WebContents, label: string): void {
    this.paneSenders.set(wc.id, label);
    wc.once('destroyed', () => this.paneSenders.delete(wc.id));
  }

  unregisterPane(wc: WebContents): void {
    this.paneSenders.delete(wc.id);
  }

  paneLabelOf(wcId: number): string | undefined {
    return this.paneSenders.get(wcId);
  }

  isShell(ev: IpcMainEvent | IpcMainInvokeEvent): boolean {
    return this.shellSenders.has(ev.sender.id);
  }

  isPaneMainFrame(ev: IpcMainEvent): boolean {
    if (!this.paneSenders.has(ev.sender.id)) return false;
    const f = ev.senderFrame;
    // IPC-2: main frame only. Compare frame parentage, not URLs: during a pending navigation or redirect
    // sender.getURL() can differ from the frame's URL, which silently dropped valid captures.
    return f === null || f.parent === null;
  }

  /**
   * UI -> main invoke handler with full validation (IPC-1).
   * validate must narrow the payload; a false -> {ok:false, code:'invalid'}.
   */
  handleUI<P>(
    channel: string,
    validate: (payload: unknown) => payload is P,
    handler: (payload: P, ev: IpcMainInvokeEvent) => Promise<Result<unknown>> | Result<unknown>,
  ): void {
    ipcMain.handle(channel, async (ev, payload) => {
      try {
        if (!this.shellSenders.has(ev.sender.id)) {
          return err('forbidden', 'unexpected sender');
        }
        const frameUrl = ev.senderFrame ? ev.senderFrame.url : ev.sender.getURL();
        if (!frameUrl.startsWith('app://shell/')) {
          return err('forbidden', 'unexpected frame origin');
        }
        if (!validate(payload)) {
          return err('invalid', `invalid payload for ${channel}`);
        }
        return await handler(payload, ev);
      } catch (e) {
        return err('error', String(e && (e as Error).message ? (e as Error).message : e));
      }
    });
  }

  /** Pane-preload -> main event handler with sender validation (IPC-2). */
  onPane<P>(
    channel: string,
    validate: (payload: unknown) => payload is P,
    handler: (payload: P, label: string, ev: IpcMainEvent) => void,
  ): void {
    ipcMain.on(channel, (ev, payload) => {
      if (!this.isPaneMainFrame(ev)) return; // drop, silently, per IPC-2
      if (!validate(payload)) return;
      const label = this.paneSenders.get(ev.sender.id);
      if (label === undefined) return;
      try {
        handler(payload, label, ev);
      } catch {
        /* handler errors must not take the app down (NF-4) */
      }
    });
  }
}
