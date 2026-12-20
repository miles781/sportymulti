// src/main/layoutService.ts — cell math, setBounds on views, debounced
// relayout (PM-4..PM-7, EL-6, EL-31, AD-2, DK-4, LT-5).
//
// View stack (bottom to top): panes -> chrome-top -> status-bottom -> drawer.
// Panes NEVER cover the shell UI (DK-4): the pane area excludes the top band
// and bottom strip; the drawer overlays panes but is above them.

import type { BaseWindow, WebContentsView } from 'electron';
import { cells, type Cell } from '../shared/pure/layout';
import type { ConfigStore } from './configStore';

export const MIN_CONTENT_HEIGHT = 120; // PM-5
const DEBOUNCE_MS = 120; // PM-7
export const TOPBAR_CLAMP = { min: 40, max: 240 }; // PM-6
export const TOPBAR_DEFAULT = 72;
const STATUS_HEIGHT_DEFAULT = 34; // bottom strip (DK-4)

export class LayoutService {
  private topBar = TOPBAR_DEFAULT;
  private timer: NodeJS.Timeout | null = null;
  private drawerOpen = false;
  private paneManager: PaneManagerLike | null = null;
  private statusHeight = STATUS_HEIGHT_DEFAULT;

  constructor(
    private win: BaseWindow,
    private top: WebContentsView,
    private bottom: WebContentsView,
    private drawer: WebContentsView,
    private cfg: ConfigStore,
    private log: () => { log(msg: string): void },
  ) {
    win.on('resize', () => this.schedule());
    win.on('maximize', () => this.schedule());
    win.on('unmaximize', () => this.schedule());
    win.on('enter-full-screen', () => this.schedule());
    win.on('leave-full-screen', () => this.schedule());
  }

  setPaneManager(pm: PaneManagerLike): void {
    this.paneManager = pm;
  }

  /** PM-6: shell UI reports its top-band height; clamped 40..240; idempotent. */
  setTopBarHeight(h: number): void {
    const v = Math.min(Math.max(Math.round(h), TOPBAR_CLAMP.min), TOPBAR_CLAMP.max);
    if (v === this.topBar) return; // same value -> no relayout
    this.topBar = v;
    this.schedule();
  }

  getTopBarHeight(): number {
    return this.topBar;
  }

  /** DK-4: the status strip reports its height too. */
  setStatusHeight(h: number): void {
    const v = Math.max(16, Math.round(h));
    if (v === this.statusHeight) return;
    this.statusHeight = v;
    this.schedule();
  }

  setDrawerOpen(open: boolean): void {
    this.drawerOpen = open;
    if (open) {
      this.drawer.setBounds(this.drawerRect());
    } else {
      this.drawer.setBounds({ x: 0, y: 0, width: 0, height: 0 });
    }
  }

  isDrawerOpen(): boolean {
    return this.drawerOpen;
  }

  /** PM-7: 10 resize events in 50 ms -> one pass. */
  schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.apply();
    }, DEBOUNCE_MS);
  }

  /** Apply immediately (used after pane open/close which already debounces). */
  apply(): void {
    const [W, H] = this.contentSize();
    const paneH = Math.max(MIN_CONTENT_HEIGHT, H - this.topBar - this.statusHeight);
    this.top.setBounds({ x: 0, y: 0, width: W, height: this.topBar });
    this.bottom.setBounds({ x: 0, y: H - this.statusHeight, width: W, height: this.statusHeight });
    if (this.drawerOpen) this.drawer.setBounds(this.drawerRect());

    const labels = this.paneManager?.orderedLabels() ?? [];
    const { out } = cells(labels.length, W, paneH);
    const map = new Map<string, Cell>();
    labels.forEach((l, i) => {
      const c = out[i];
      if (!c) return;
      map.set(l, { x: c.x, y: this.topBar + c.y, w: c.w, h: c.h });
    });
    this.paneManager?.applyCells(map);
    this.log().log(`layout: n=${labels.length} W=${W} H=${H} top=${this.topBar} paneH=${paneH}`);
  }

  /** Cells for the current pane set (PM-4 math), for the layout event. */
  currentCells(): { cells: Cell[]; cols: number; rows: number; W: number; H: number } {
    const [W, H] = this.contentSize();
    const paneH = Math.max(MIN_CONTENT_HEIGHT, H - this.topBar - this.statusHeight);
    const labels = this.paneManager?.orderedLabels() ?? [];
    const { out, cols, rows } = cells(labels.length, W, paneH);
    return { cells: out, cols, rows, W, H: paneH };
  }

  /** Window content size; pane area height never below MIN_CONTENT_HEIGHT. */
  contentSize(): [number, number] {
    const b = this.win.getContentBounds();
    return [Math.max(1, b.width), Math.max(1, b.height)];
  }

  private drawerRect(): { x: number; y: number; width: number; height: number } {
    const [W, H] = this.contentSize();
    const dw = Math.min(380, W - 40);
    return { x: W - dw, y: 0, width: dw, height: H };
  }

  maxPanes(): number {
    return this.cfg.get().maxPanes;
  }
}

export interface PaneManagerLike {
  orderedLabels(): string[];
  applyCells(map: Map<string, Cell>): void;
}
