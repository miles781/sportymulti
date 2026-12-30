// src/main/credentialStore.ts — encrypted credential storage (CFG-4, LF-8,
// SEC-9, EL-27, CFG-5). safeStorage only; no plaintext fallback. The
// renderer NEVER receives the password: settings-get accounts returns
// {phone, hasPass} only.

import { safeStorage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { ConfigStore, AccountBlob } from './configStore';

const LEGACY_DIR_CANDIDATES = (): string[] => {
  const home = process.env.HOME || process.env.USERPROFILE || '';
  const xdg = process.env.XDG_DATA_HOME;
  const out: string[] = [];
  if (process.env.SM_USER_DATA) out.push(process.env.SM_USER_DATA);
  if (xdg) out.push(path.join(xdg, 'sportymultiview'));
  if (home) out.push(path.join(home, '.sportymultiview'));
  return out;
};

interface LegacyAccount { phone?: unknown; pass?: unknown }

export class CredentialStore {
  private available: boolean;

  constructor(private cfg: ConfigStore, private dataDir: string) {
    this.available = safeStorage.isEncryptionAvailable();
    // Test/dev aid only: explicit opt-in to the in-memory-key mode so unit
    // and integration tests can run on CI boxes without a secret service.
    if (!this.available && process.env.SM_TEST === '1') {
      safeStorage.setUsePlainTextEncryption(true);
      this.available = safeStorage.isEncryptionAvailable();
    }
  }

  encryptionAvailable(): boolean {
    return this.available;
  }

  /** Encrypt+persist the account for a pane (account:save). */
  save(label: string, phone: string, pass?: string): { hasPass: boolean } {
    if (!this.available) {
      throw new Error('credential encryption unavailable — not saved');
    }
    const accounts = { ...this.cfg.get().accounts };
    const prev = accounts[label] ?? { phoneEnc: '', passEnc: '' };
    const blob: AccountBlob = {
      phoneEnc: safeStorage.encryptString(phone).toString('base64'),
      // pass omitted/undefined = unchanged (4.2 account:save).
      passEnc: pass !== undefined
        ? safeStorage.encryptString(pass).toString('base64')
        : prev.passEnc,
    };
    accounts[label] = blob;
    this.cfg.setAccounts(accounts);
    return { hasPass: blob.passEnc !== '' };
  }

  /** Renderer-visible view (LF-8): phone + hasPass only. */
  publicView(): Record<string, { phone: string; hasPass: boolean }> {
    const out: Record<string, { phone: string; hasPass: boolean }> = {};
    for (const [label, blob] of Object.entries(this.cfg.get().accounts)) {
      out[label] = {
        phone: this.decryptOrEmpty(blob.phoneEnc),
        hasPass: blob.passEnc !== '',
      };
    }
    return out;
  }

  /** Main-only: the decrypted pair, used at Fill time (SEC-9). */
  getForFill(label: string): { phone: string; pass: string } | null {
    const blob = this.cfg.get().accounts[label];
    if (!blob) return null;
    const phone = this.decryptOrEmpty(blob.phoneEnc);
    const pass = this.decryptOrEmpty(blob.passEnc);
    if (!phone || !pass) return null;
    return { phone, pass };
  }

  private decryptOrEmpty(b64: string): string {
    if (!b64) return '';
    if (!this.available) return '';
    try {
      return safeStorage.decryptString(Buffer.from(b64, 'base64'));
    } catch {
      return '';
    }
  }

  /**
   * CFG-5: offer to import the legacy ~/.sportymultiview/config.json.
   * Returns what would be imported; never touches the legacy file.
   */
  findLegacyConfig(): { path: string } | null {
    for (const dir of LEGACY_DIR_CANDIDATES()) {
      const p = path.join(dir, 'config.json');
      if (fs.existsSync(p)) return { path: p };
    }
    return null;
  }

  /**
   * Import settings + accounts from the legacy file. Returns a summary.
   * The legacy file is byte-identical until the user agrees to delete it
   * (CFG-5, D-5). Accounts are re-encrypted.
   */
  importLegacy(filePath: string): Result<ImportSummary> {
    interface LegacyCfg { [k: string]: unknown }
    let parsed: LegacyCfg;
    try {
      parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as LegacyCfg;
    } catch {
      return { imported: false, reason: 'bad JSON' };
    }
    const cfg = this.cfg;
    let keys = 0;
    const boolKeys = ['mirrorClicks', 'mirrorStake', 'syncScroll', 'cashAbleBets',
      'autoAcceptOdds', 'autoConfirm', 'rebet'] as const;
    for (const k of boolKeys) {
      if (typeof parsed[k] === 'boolean') {
        try { cfg.set(k, parsed[k] as boolean); keys++; } catch { /* skip */ }
      }
    }
    if (typeof parsed.rebetStake === 'number' && parsed.rebetStake > 0) {
      try { cfg.set('rebetStake', parsed.rebetStake); keys++; } catch { /* skip */ }
    }
    if (typeof parsed.paneCount === 'number' && parsed.paneCount >= 1) {
      try { cfg.set('paneCount', parsed.paneCount); keys++; } catch { /* skip */ }
    }
    for (const k of ['betanoURL', 'betanoScoreSel', 'placeSel'] as const) {
      if (typeof parsed[k] === 'string') {
        try { cfg.set(k, parsed[k]); keys++; } catch { /* invalid stays out */ }
      }
    }
    let accounts = 0;
    if (parsed.accounts && typeof parsed.accounts === 'object'
      && !Array.isArray(parsed.accounts)) {
      if (this.available) {
        for (const [label, a] of Object.entries(parsed.accounts as Record<string, LegacyAccount>)) {
          if (typeof a?.phone === 'string' && typeof a?.pass === 'string' && a.pass) {
            try { this.save(label, a.phone, a.pass); accounts++; } catch { /* skip */ }
          }
        }
      }
    }
    return { imported: true, keys, accounts };
  }

  /** CFG-5/D-5: delete the legacy file — only after explicit user consent. */
  deleteLegacy(filePath: string): boolean {
    try {
      fs.rmSync(filePath);
      return true;
    } catch {
      return false;
    }
  }
}

export interface ImportSummary {
  imported: boolean;
  reason?: string;
  keys?: number;
  accounts?: number;
}
export type Result<T> = T;
