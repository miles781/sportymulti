// Bundle the sandboxed preloads (ESM->CJS single file). Sandboxed preloads
// cannot require relative modules (Electron sandbox loader), so the preload
// and its pure imports must ship as ONE file (TP-3).
import esbuild from 'esbuild';

const targets = [
  { in: 'src/preload/pane/pane.ts', out: 'dist/preload/pane/pane.js' },
  { in: 'src/preload/shell/shell.ts', out: 'dist/preload/shell/shell.js' },
];

for (const t of targets) {
  await esbuild.build({
    entryPoints: [t.in],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'chrome130',
    outfile: t.out,
    external: ['electron'],
    minify: false,
    logLevel: 'info',
  });
  console.log('bundled', t.out);
}
