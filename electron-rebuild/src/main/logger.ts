// src/main/logger.ts — ring + rotating file log (LG-1..LG-7, EL-28, R1, R3).
// Format "[HH:MM:SS] message" (xlog.go). Rotation at start and > 5 MB,
// keeping 3 files. Redaction happens in the caller via pure/redact.

import fs from 'node:fs';
import path from 'node:path';

const RING_MAX = 512; // LG-1
const ROTATE_BYTES = 5 * 1024 * 1024; // LG-4: rotate above 5 MB
const KEEP = 3; // LG-4: multiview.log + .1 + .2

export class Logger {
  private lines: string[] = [];
  private stream: fs.WriteStream | null = null;
  private filePath = '';
  private pending: string[] = [];
  private writing = false;

  constructor(private dir: string) {}

  start(): void {
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      this.filePath = path.join(this.dir, 'multiview.log');
      this.rotateIfNeeded();
      this.stream = fs.createWriteStream(this.filePath, { flags: 'a' });
      this.stream.on('error', () => { this.stream = null; });
      this.log(`- session start ${new Date().toISOString()} -`);
    } catch {
      this.stream = null;
    }
  }

  /** LG-4: rotate at start (shift .1->.2, .log->.1) and above 5 MB. */
  private rotateIfNeeded(): void {
    if (!this.filePath) return;
    try {
      if (fs.existsSync(this.filePath) && fs.statSync(this.filePath).size > ROTATE_BYTES) {
        this.shift();
      }
    } catch {
      /* rotation is best-effort */
    }
  }

  private shift(): void {
    for (let i = KEEP - 2; i >= 1; i--) {
      const from = `${this.filePath}.${i}`;
      const to = `${this.filePath}.${i + 1}`;
      if (fs.existsSync(from)) fs.renameSync(from, to);
    }
    fs.renameSync(this.filePath, `${this.filePath}.1`);
  }

  log(message: string): void {
    const line = `[${new Date().toTimeString().slice(0, 8)}] ${message}`;
    this.lines.push(line);
    if (this.lines.length > RING_MAX) {
      this.lines.splice(0, this.lines.length - RING_MAX);
    }
    this.append(line);
  }

  private append(line: string): void {
    if (!this.stream) return;
    this.pending.push(line);
    void this.flush();
  }

  private async flush(): Promise<void> {
    if (this.writing || !this.stream) return;
    this.writing = true;
    while (this.pending.length && this.stream) {
      const line = this.pending.shift();
      if (line === undefined) break;
      if (this.stream.write(line + '\n')) continue;
      await new Promise<void>((resolve) => this.stream?.once('drain', () => resolve()));
    }
    this.writing = false;
    // LG-4: size check after big bursts
    try {
      if (this.filePath && fs.existsSync(this.filePath)
        && fs.statSync(this.filePath).size > ROTATE_BYTES) {
        this.stream.end();
        this.shift();
        this.stream = fs.createWriteStream(this.filePath, { flags: 'a' });
        this.stream.on('error', () => { this.stream = null; });
      }
    } catch {
      /* best-effort */
    }
  }

  /** LG-2: default 200, cap at ring size; n<=0 or >512 -> 200. */
  tail(n: number): string[] {
    let k = n;
    if (k <= 0 || k > RING_MAX) k = 200;
    if (this.lines.length < k) k = this.lines.length;
    return this.lines.slice(this.lines.length - k);
  }

  get logDir(): string {
    return this.dir;
  }
}

/** LG-6: crash/exception logging with a stack, from anywhere in main. */
export function installProcessHandlers(log: Logger): void {
  process.on('uncaughtException', (e) => {
    log.log(`uncaughtException: ${String(e && e.stack ? e.stack : e)}`);
  });
  process.on('unhandledRejection', (reason) => {
    log.log(`unhandledRejection: ${String(reason)}`);
  });
}
