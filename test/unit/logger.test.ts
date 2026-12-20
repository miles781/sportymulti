// test/unit/logger.test.ts — LG-1/LG-2/LG-4: ring, tail defaults, rotation.
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Logger } from '../../src/main/logger';

let tmp: string;
const newLogger = (): Logger => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'smlog-'));
  const l = new Logger(tmp);
  l.start();
  return l;
};
afterEach(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ok */ } });

describe('LG-1 ring of 512 lines', () => {
  it('600 lines -> tail returns 512', () => {
    const l = newLogger();
    for (let i = 0; i < 600; i++) l.log('line ' + i);
    // LG-2: n above 512 means 200 (legacy semantics); ask for exactly the cap.
    expect(l.tail(9999)).toHaveLength(200);
    expect(l.tail(512)).toHaveLength(512);
    expect(l.tail(512)[0]).toContain('line 88'); // 600-512=88
  });
});

describe('LG-2 tail defaults', () => {
  it('n<=0 or >512 -> 200', () => {
    const l = newLogger();
    for (let i = 0; i < 300; i++) l.log('x' + i);
    expect(l.tail(0)).toHaveLength(200);
    expect(l.tail(-1)).toHaveLength(200);
    expect(l.tail(600)).toHaveLength(200);
    expect(l.tail(250)).toHaveLength(250);
  });
});

describe('LG-1 format [HH:MM:SS] message', () => {
  it('lines carry the time prefix', () => {
    const l = newLogger();
    l.log('hello');
    expect(l.tail(10).some((s) => /^\[\d{2}:\d{2}:\d{2}\] hello$/.test(s))).toBe(true);
  });
});

describe('LG-4 rotation above 5 MB, keep 3', () => {
  it('writes >5MB -> multiview.log shrinks via shift', async () => {
    const l = newLogger();
    const big = 'x'.repeat(1024 * 512); // 0.5 MB per line
    for (let i = 0; i < 14; i++) l.log(big + ' ' + i);
    await new Promise((r) => setTimeout(r, 1500)); // let the stream drain + rotate
    const files = fs.readdirSync(tmp).filter((f) => f.startsWith('multiview.log'));
    expect(files.some((f) => f === 'multiview.log')).toBe(true);
    expect(files.some((f) => f === 'multiview.log.1')).toBe(true);
    expect(fs.statSync(path.join(tmp, 'multiview.log')).size).toBeLessThan(6 * 1024 * 1024);
  });
});
