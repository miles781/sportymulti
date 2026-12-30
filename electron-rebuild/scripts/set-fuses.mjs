// BLD/SEC-10: set Electron fuses on the packaged binary right after pack,
// before NSIS compresses the installer (called from the `afterPack` hook in
// electron-builder.yml). Also runnable standalone over any built copy:
//   node scripts/set-fuses.mjs "C:\path\to\Sporty Multiview.exe"
//
// Fuses (see scripts/fuses.config.json): RunAsNode off, NODE_OPTIONS off,
// --inspect off, OnlyLoadAppFromAsar on, ASAR integrity validation on.
import { FuseV1Options, FuseVersion, flipFuses, getCurrentFuseWire } from '@electron/fuses';
import { existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { basename, extname } from 'node:path';

// NOTE: flipFuses interprets config values as booleans (truthy → ENABLE,
// falsy → DISABLE, absent → INHERIT). Never pass FuseState constants here.
const STATES = {
  [FuseV1Options.RunAsNode]: false,
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
  [FuseV1Options.EnableNodeCliInspectArguments]: false,
  [FuseV1Options.OnlyLoadAppFromAsar]: true,
  [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
};

// Wait for the file to quiesce after electron-builder writes it.
async function quiesce(exePath) {
  let size = -1;
  for (let i = 0; i < 10; i++) {
    const s = await stat(exePath);
    if (s.size === size) return;
    size = s.size;
    await new Promise((r) => setTimeout(r, 300));
  }
}

async function applyTo(exePath) {
  if (!existsSync(exePath) || !/\.(exe)$/i.test(extname(exePath))) {
    throw new Error(`not a Windows Electron binary: ${exePath}`);
  }
  await quiesce(exePath);
  const before = await getCurrentFuseWire(exePath);
  const beforeSummary = Object.keys(FuseV1Options)
    .filter((n) => Number.isNaN(Number(n)))
    .map((n) => `${n}=${before[FuseV1Options[n]] === 49 ? 'ENABLE' : before[FuseV1Options[n]] === 48 ? 'DISABLE' : 'INHERIT'}`)
    .join(', ');
  await flipFuses(exePath, {
    version: FuseVersion.V1,
    ...STATES,
    resetAdHocDarwinSignature: false,
  });
  console.log(`set-fuses: applied to ${basename(exePath)}`);
  console.log(`set-fuses: before → ${beforeSummary}`);
}

async function main() {
  const targets = process.argv.slice(2).filter((a) => !a.startsWith('-'));
  if (targets.length === 0) {
    throw new Error('usage: node scripts/set-fuses.mjs <path-to-electron.exe> [...]');
  }
  for (const t of targets) await applyTo(t);
}

main().catch((err) => {
  console.error(`set-fuses: ${err?.message ?? err}`);
  process.exitCode = 1;
});
