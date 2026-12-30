// BLD/SEC-10: verify that the fuses are actually baked into a packaged exe.
// Run after `npm run package` (or against any Electron binary):
//   node scripts/check-fuses.mjs "out\win-unpacked\Sporty Multiview.exe"
//   npx @electron/fuses read --app "out\win-unpacked\Sporty Multiview.exe"
// Exits non-zero if any required fuse is in the wrong state.
import { FuseState, FuseV1Options, getCurrentFuseWire } from '@electron/fuses';
import { existsSync } from 'node:fs';
import { basename } from 'node:path';

// name → required state; keep in sync with scripts/fuses.config.json.
const REQUIRED = {
  RunAsNode: FuseState.DISABLE,
  EnableNodeOptionsEnvironmentVariable: FuseState.DISABLE,
  EnableNodeCliInspectArguments: FuseState.DISABLE,
  OnlyLoadAppFromAsar: FuseState.ENABLE,
  EnableEmbeddedAsarIntegrityValidation: FuseState.ENABLE,
};

async function main() {
  const target = process.argv.slice(2).find((a) => !a.startsWith('-'));
  if (!target || !existsSync(target)) {
    console.error('check-fuses: usage: node scripts/check-fuses.mjs <path-to-electron.exe>');
    process.exitCode = 1;
    return;
  }
  const wire = await getCurrentFuseWire(target);
  let failed = 0;
  console.log(`check-fuses: ${basename(target)}`);
  for (const [name, want] of Object.entries(REQUIRED)) {
    const got = wire[FuseV1Options[name]];
    const ok = got === want;
    if (!ok) failed++;
    console.log(
      `  ${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(42)} ${got === FuseState.ENABLE ? 'ENABLE' : got === FuseState.DISABLE ? 'DISABLE' : `INHERIT(${got})`} (want ${want === FuseState.ENABLE ? 'ENABLE' : 'DISABLE'})`,
    );
  }
  if (failed > 0) {
    console.error(`check-fuses: FAILED (${failed} fuse(s) in wrong state)`);
    process.exitCode = 1;
  } else {
    console.log('check-fuses: all required fuses OK');
  }
}

main().catch((err) => {
  console.error(`check-fuses: ${err?.message ?? err}`);
  process.exitCode = 1;
});
