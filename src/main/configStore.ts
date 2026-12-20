// src/main/configStore.ts — config.json (5.2) with serialized atomic saves
// (CFG-2, CFG-3, CFG-6, CFG-7, ST-2, ST-5, ST-6, ST-7, B7, B13, S6).
//
// Schema-driven: SETTING_KEYS + validators are the one place that decides
// what settings-get returns and settings-set accepts (Q2). The computed
// `layout` is never persisted (CFG-3). Accounts are stored only in their
// encrypted form; CredentialStore owns them (see credentialStore.ts) — this
// store persists `{ phoneEnc, passEnc }` blobs.

import fs from 'node:fs';
import path from 'node:path';

export interface AutoCashEntry {
  enabled: boolean;
  targetProfit: number;
  intervalSecs: number;
  mode: '%' | 'ratio' | 'abs';
  at: number;
}

export interface AccountBlob {
  phoneEnc: string; // safeStorage-encrypted, base64
  passEnc: string;  // '' = no password saved
}

export interface WindowRect {
  x?: number; y?: number; width: number; height: number; maximized?: boolean;
}

export interface ConfigData {
  schemaVersion: number;
  maxPanes: number;
  paneCount: number; // 0 = never set (open default 5)
  mirrorClicks: boolean;
  mirrorStake: boolean;
  syncScroll: boolean;
  cashAbleBets: boolean;
  autoAcceptOdds: boolean;
  autoConfirm: boolean;
  rebet: boolean;
  rebetStake: number;
  betanoURL: string;
  betanoScoreSel: string;
  placeSel: string;
  stakeSel: string;
  confirmSel: string;
  oddsSel: string;
  slipSel: string;
  autoCashout: Record<string, AutoCashEntry>;
  accounts: Record<string, AccountBlob>;
  window?: WindowRect;
}

// cfg.go:82-94 defaults (ST-11); AU-11 forces enabled:false on load.
export function defaultConfig(): ConfigData {
  return {
    schemaVersion: 1,
    maxPanes: envInt('SM_PANES', 5),
    paneCount: 0,
    mirrorClicks: true,
    mirrorStake: true,
    syncScroll: true,
    cashAbleBets: true,
    autoAcceptOdds: false,
    autoConfirm: false,
    rebet: false,
    rebetStake: 10,
    betanoURL: '',
    betanoScoreSel: '',
    placeSel: '',
    stakeSel: '',
    confirmSel: '',
    oddsSel: '',
    slipSel: '',
    autoCashout: {},
    accounts: {},
  };
}

function envInt(name: string, def: number): number {
  const v = process.env[name];
  if (v && /^\d+$/.test(v)) return parseInt(v, 10);
  return def;
}

/** cfg.go:333-339 — the Panels cap: 5 unless SM_PANES is larger. */
export function maxPanesCap(): number {
  const n = envInt('SM_PANES', 5);
  return n > 5 ? n : 5;
}

const CFG_FILE = 'config.json';

type Listener = (cfg: ConfigData) => void;

export class ConfigStore {
  private data: ConfigData = defaultConfig();
  private saveQueue: Promise<void> = Promise.resolve();
  private listeners = new Set<Listener>();
  private corruptNote = '';

  constructor(private dir: string) {}

  load(): void {
    const file = path.join(this.dir, CFG_FILE);
    let raw: Buffer | null = null;
    try {
      raw = fs.readFileSync(file);
    } catch {
      this.data = defaultConfig(); // CFG-1: missing file -> defaults
      return;
    }
    try {
      const parsed = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
      this.data = this.sanitize(parsed);
    } catch {
      // CFG-2 + CFG-3: corrupt -> defaults, keep the file as .corrupt-<t>.
      this.data = defaultConfig();
      try {
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        fs.renameSync(file, path.join(this.dir, `${CFG_FILE}.corrupt-${stamp}`));
        this.corruptNote =
          'config.json was corrupt and has been saved as config.json.corrupt-<time>. Defaults were loaded.';
      } catch {
        this.corruptNote = 'config.json was corrupt. Defaults were loaded.';
      }
    }
    // ST-7/B13: recreate null maps. AU-11: force enabled:false on load.
    if (!this.data.autoCashout) this.data.autoCashout = {};
    if (!this.data.accounts) this.data.accounts = {};
    for (const e of Object.values(this.data.autoCashout)) e.enabled = false;
  }

  get corruptNotice(): string {
    const n = this.corruptNote;
    this.corruptNote = '';
    return n;
  }

  /** Validate + merge a parsed object into a full ConfigData (SEC-16). */
  private sanitize(parsed: Record<string, unknown>): ConfigData {
    const d = defaultConfig();
    const num = (v: unknown): number | null =>
      typeof v === 'number' && Number.isFinite(v) ? v : null;
    const bool = (v: unknown): boolean | null => typeof v === 'boolean' ? v : null;
    const str = (v: unknown): string | null => typeof v === 'string' ? v : null;

    d.schemaVersion = num(parsed.schemaVersion) ?? 1;
    const mp = num(parsed.maxPanes);
    if (mp !== null) d.maxPanes = Math.min(Math.max(1, Math.round(mp)), maxPanesCap());
    const pc = num(parsed.paneCount);
    if (pc !== null && pc >= 0) d.paneCount = Math.min(Math.round(pc), maxPanesCap());
    for (const k of ['mirrorClicks', 'mirrorStake', 'syncScroll', 'cashAbleBets',
      'autoAcceptOdds', 'autoConfirm', 'rebet'] as const) {
      const b = bool(parsed[k]);
      if (b !== null) d[k] = b;
    }
    const rs = num(parsed.rebetStake);
    if (rs !== null && rs > 0) d.rebetStake = rs;
    for (const k of ['betanoURL', 'betanoScoreSel', 'placeSel', 'stakeSel',
      'confirmSel', 'oddsSel', 'slipSel'] as const) {
      const s = str(parsed[k]);
      if (s !== null) d[k] = s;
    }
    if (parsed.autoCashout && typeof parsed.autoCashout === 'object'
      && !Array.isArray(parsed.autoCashout)) {
      for (const [label, v] of Object.entries(parsed.autoCashout as Record<string, unknown>)) {
        const e = this.sanitizeAutocash(label, v);
        if (e) d.autoCashout[label] = e;
      }
    }
    if (parsed.accounts && typeof parsed.accounts === 'object'
      && !Array.isArray(parsed.accounts)) {
      for (const [label, v] of Object.entries(parsed.accounts as Record<string, unknown>)) {
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          const a = v as Record<string, unknown>;
          const phoneEnc = typeof a.phoneEnc === 'string' ? a.phoneEnc : '';
          const passEnc = typeof a.passEnc === 'string' ? a.passEnc : '';
          if (phoneEnc || passEnc) d.accounts[label] = { phoneEnc, passEnc };
        }
      }
    }
    if (parsed.window && typeof parsed.window === 'object' && !Array.isArray(parsed.window)) {
      const w = parsed.window as Record<string, unknown>;
      if (num(w.width) && num(w.height)) {
        d.window = {
          width: num(w.width) as number,
          height: num(w.height) as number,
          x: num(w.x) ?? undefined,
          y: num(w.y) ?? undefined,
          maximized: bool(w.maximized) ?? false,
        };
      }
    }
    return d;
  }

  private sanitizeAutocash(label: string, v: unknown): AutoCashEntry | null {
    if (!/^P([1-9]|1[0-9])$/.test(label)) return null; // AU-13: pane labels only
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const o = v as Record<string, unknown>;
    const mode = ['%', 'ratio', 'abs'].includes(String(o.mode)) ? o.mode as AutoCashEntry['mode'] : null;
    if (mode === null) return null; // F-10: mode required and validated
    const tp = typeof o.targetProfit === 'number' && Number.isFinite(o.targetProfit) && o.targetProfit >= 0
      ? o.targetProfit : 0;
    const at = typeof o.at === 'number' && Number.isFinite(o.at) && o.at >= 0 ? o.at : 0;
    const iv = typeof o.intervalSecs === 'number' && Number.isInteger(o.intervalSecs)
      && o.intervalSecs >= 2 && o.intervalSecs <= 3600 ? o.intervalSecs : 5;
    return { enabled: false, targetProfit: tp, intervalSecs: iv, mode, at };
  }

  get(): ConfigData {
    return this.data;
  }

  onChange(fn: Listener): void {
    this.listeners.add(fn);
  }

  private emitChange(): void {
    for (const fn of this.listeners) fn(this.data);
  }

  /** ST-5/F-8: typed set with validation; throws Error with a reason. */
  set(key: string, value: unknown): void {
    const d = this.data;
    switch (key) {
      case 'maxPanes':
        if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > maxPanesCap()) {
          throw new Error(`maxPanes must be an integer 1..${maxPanesCap()}`);
        }
        d.maxPanes = value;
        break;
      case 'paneCount':
        if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > maxPanesCap()) {
          throw new Error(`paneCount must be an integer 1..${maxPanesCap()}`);
        }
        d.paneCount = value;
        break;
      case 'mirrorClicks': case 'mirrorStake': case 'syncScroll':
      case 'cashAbleBets': case 'autoAcceptOdds': case 'autoConfirm': case 'rebet':
        if (typeof value !== 'boolean') throw new Error(`${key} must be a boolean`);
        d[key] = value;
        break;
      case 'rebetStake':
        if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
          throw new Error('rebetStake must be a finite number > 0');
        }
        d.rebetStake = value;
        break;
      case 'betanoURL': case 'betanoScoreSel': case 'placeSel':
      case 'stakeSel': case 'confirmSel': case 'oddsSel': case 'slipSel':
        if (typeof value !== 'string') throw new Error(`${key} must be a string`);
        d[key] = value;
        break;
      case 'accounts':
        throw new Error('accounts cannot be set directly');
      default:
        // S6/ST-5: unknown keys create nothing.
        throw new Error(`unknown setting: ${key}`);
    }
    void this.save();
    this.emitChange();
  }

  setAutoCash(label: string, entry: Partial<AutoCashEntry>): void {
    if (!/^P([1-9]|1[0-9])$/.test(label)) throw new Error(`invalid pane label: ${label}`);
    const cur = this.data.autoCashout[label] ?? {
      enabled: false, targetProfit: 0, intervalSecs: 5, mode: '%', at: 0,
    };
    // AU-6: intervalSecs 0 means "keep the stored interval" (toolbar), so it
    // must NOT spread over cur before the explicit check below.
    const { intervalSecs: incomingInterval, ...rest } = entry;
    const next: AutoCashEntry = { ...cur, ...rest };
    if (!['%', 'ratio', 'abs'].includes(next.mode)) throw new Error('mode must be %, ratio or abs');
    if (!Number.isFinite(next.targetProfit) || next.targetProfit < 0) throw new Error('targetProfit must be >= 0');
    if (!Number.isFinite(next.at) || next.at < 0) throw new Error('at must be >= 0');
    if (next.enabled && next.targetProfit <= 0 && next.at <= 0) {
      throw new Error('Set a threshold'); // AU-8
    }
    // AU-6: interval only >=2 accepted; 0/undefined = keep stored (toolbar).
    if (incomingInterval !== undefined && incomingInterval !== 0) {
      if (!Number.isInteger(incomingInterval) || incomingInterval < 2 || incomingInterval > 3600) {
        throw new Error('intervalSecs must be an integer 2..3600');
      }
      next.intervalSecs = incomingInterval;
    }
    this.data.autoCashout[label] = next;
    void this.save();
    this.emitChange();
  }

  setWindow(w: WindowRect): void {
    this.data.window = w;
    void this.save();
  }

  setAccounts(accounts: Record<string, AccountBlob>): void {
    this.data.accounts = accounts;
    void this.save();
    this.emitChange();
  }

  /**
   * CFG-6/ST-6: serialized saves; unique temp file; flush; rename; .bak of
   * the previous good file. All saves queue on one promise chain.
   */
  private save(): Promise<void> {
    this.saveQueue = this.saveQueue.then(() => this.saveNow()).catch(() => {});
    return this.saveQueue;
  }

  private saveNow(): Promise<void> {
    return new Promise((resolve) => {
      try {
        fs.mkdirSync(this.dir, { recursive: true });
        const file = path.join(this.dir, CFG_FILE);
        const tmp = path.join(this.dir,
          `${CFG_FILE}.${process.pid}.${Date.now()}.tmp`); // B7: unique temp
        const body = JSON.stringify(this.data, null, 2);
        const fd = fs.openSync(tmp, 'w', 0o600); // cfg.go:96 mode 0600
        fs.writeSync(fd, body);
        fs.fsyncSync(fd);
        fs.closeSync(fd);
        try {
          if (fs.existsSync(file)) {
            try { fs.rmSync(path.join(this.dir, `${CFG_FILE}.bak`)); } catch { /* ok */ }
            fs.copyFileSync(file, path.join(this.dir, `${CFG_FILE}.bak`));
          }
        } catch { /* .bak best-effort */ }
        fs.renameSync(tmp, file);
      } catch {
        /* save failures are logged by the caller hook */
      }
      resolve();
    });
  }

  flush(): Promise<void> {
    return this.saveQueue;
  }
}
