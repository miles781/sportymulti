// scripts/copy-assets.mjs — copy shell UI (html/css/js) into dist/shell/.
// (preload + main compile via tsc.) No .ts sources ship in dist.
import fs from 'node:fs';
import path from 'node:path';

import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
fs.cpSync(path.join(root, 'src/shell'), path.join(root, 'dist/shell'), {
  recursive: true,
  filter: (src) => !src.endsWith('.ts'),
});
console.log('assets copied');
