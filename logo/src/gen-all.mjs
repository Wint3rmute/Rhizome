// gen-all.mjs — regenerates every declaratively generated graphic (SVGs and
// the web app's copies of them). Run via `npm run gen:all` from logo/; the
// `assets` Nix script wraps it and adds favicon.ico. Steps run in order
// because later ones read earlier outputs (the lockup embeds the mark).

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = 'remotion/public';
const MOLECULES = 'renders/molecule';

const node = (script, ...args) => execFileSync('node', [`src/${script}.mjs`, ...args], { cwd: root, stdio: 'inherit' });

// Light variants (black on transparent), then the white-on-dark variants.
for (const [suffix, fill] of [['', []], ['-white', ['--fill', '#fff']]]) {
  const mark = `${PUBLIC}/molecule-ref${suffix}.svg`;
  node('molecule', '--preset', 'reference', ...fill, '--out', mark);
  node('lockup', '--mark', mark, ...fill, '--out', `${PUBLIC}/lockup-ref${suffix}.svg`);
}

node('construction', '--out', `${MOLECULES}/construction-ref.svg`);
node('construction', '--theme', 'dark', '--out', `${MOLECULES}/construction-ref-dark.svg`);

// The web build (nix `src = ./web`) cannot see logo/, so the navbar mark and
// the favicon are written under web/.
fs.copyFileSync(path.join(root, PUBLIC, 'molecule-ref.svg'), path.join(root, '../web/assets/logo-mark.svg'));
node('favicon', '--out', '../web/static/favicon.svg');
