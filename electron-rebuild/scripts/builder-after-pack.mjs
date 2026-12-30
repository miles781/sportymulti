// electron-builder afterPack hook (SEC-10): run scripts/set-fuses.mjs over
// the freshly packed exe so the fuses land in the binary BEFORE NSIS
// compresses it into the installer. Wired via `afterPack:` in
// electron-builder.yml.
import { spawn } from 'node:child_process';
import { join } from 'node:path';

export default async function afterPack(context) {
  const exeName = context.electronPlatformName === 'win32' ? 'electron.exe' : context.packager.appInfo.productName;
  const exePath = join(context.appOutDir, exeName);
  const repoRoot = join(import.meta.dirname, '..');
  console.log(`afterPack: setting fuses on ${exePath}`);
  await new Promise((resolve, reject) => {
    // @electron/fuses is CJS; run the runner script in a child process so
    // electron-builder's own module graph is not affected.
    const child = spawn(process.execPath, [join(repoRoot, 'scripts', 'set-fuses.mjs'), exePath], {
      cwd: repoRoot,
      stdio: 'inherit',
      shell: false,
    });
    child.on('error', reject);
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`set-fuses exited ${code}`))));
  });
}
