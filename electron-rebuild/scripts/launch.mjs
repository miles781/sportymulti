// scripts/launch.mjs — reliable app launcher (`npm start` / `npm run dev`).
// Fixes the usual "nothing happens" causes before handing over to Electron:
//   1. ELECTRON_RUN_AS_NODE set in the shell (VS Code terminals do this) makes
//      electron behave as plain node, so no window ever opens.
//   2. dist/ missing or older than src/ -> build first.
//   3. Electron binary not downloaded (blocked postinstall) -> clear message.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const forceBuild = args.includes('--build');
const passthrough = args.filter((a) => a !== '--build' && a !== '--no-blocklist' && a !== '--no-quic');
const env = { ...process.env };
if (args.includes('--no-blocklist')) env.SM_BLOCKLIST = 'off';
if (args.includes('--no-quic')) env.SM_NO_QUIC = '1';
if (env.ELECTRON_RUN_AS_NODE) {
  console.log('[launch] clearing ELECTRON_RUN_AS_NODE (it stops the window from opening)');
  delete env.ELECTRON_RUN_AS_NODE;
}

const newestMtime = (dir) => {
  let m = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    m = Math.max(m, e.isDirectory() ? newestMtime(f) : fs.statSync(f).mtimeMs);
  }
  return m;
};
const mainJs = path.join(root, 'dist', 'main', 'main.js');
const needBuild = forceBuild || !fs.existsSync(mainJs)
  || !fs.existsSync(path.join(root, 'dist', 'preload', 'pane', 'pane.js'))
  || !fs.existsSync(path.join(root, 'dist', 'shell', 'chrome-top', 'index.html'))
  || newestMtime(path.join(root, 'src')) > fs.statSync(mainJs).mtimeMs;
if (needBuild) {
  console.log('[launch] building...');
  const r = spawnSync('npm run build', { cwd: root, stdio: 'inherit', shell: true });
  if (r.status !== 0) { console.error('[launch] build failed - fix the errors above.'); process.exit(r.status ?? 1); }
}

let electronBin;
try {
  electronBin = createRequire(import.meta.url)('electron');
  if (typeof electronBin !== 'string' || !fs.existsSync(electronBin)) throw new Error('missing binary');
} catch {
  console.error('[launch] Electron binary is not installed. Run:\n'
    + '  rm -rf node_modules (or rmdir /s /q node_modules) && npm ci\n'
    + 'If the download is blocked, allow github.com release assets or set ELECTRON_MIRROR.');
  process.exit(1);
}

const child = spawn(electronBin, ['.', ...passthrough], { cwd: root, env, stdio: 'inherit' });
child.on('exit', (code, sig) => {
  if (code !== 0) console.error(`[launch] app exited (code=${code} signal=${sig}). See <userData>/logs/multiview.log`);
  process.exit(code ?? 1);
});
