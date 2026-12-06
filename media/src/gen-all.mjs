// gen-all.mjs — regenerates every declaratively generated graphic (SVGs and
// the web app's copies of them). Run via `npm run gen:all` from media/; the
// `assets` Nix script wraps it and adds favicon.ico. Needs WORDMARK_FONT
// (the Nix script exports it). Each generator is a pure function; this file
// only decides what goes where.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderMolecule } from './molecule.mjs';
import { renderLockup } from './lockup.mjs';
import { renderConstruction } from './construction.mjs';
import { renderFavicon } from './favicon.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fontPath = process.env.WORDMARK_FONT;
if (!fontPath) throw new Error('Set WORDMARK_FONT to Inter Display Bold (`nix run .#assets` does).');

const write = (rel, content) => {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  console.log(`wrote ${rel}`);
};

// Mark and lockup, in black and in white for dark backgrounds. The `bounds`
// sidecar is what the Remotion compositions read to size the mark.
let blackMark;
for (const [suffix, fill] of [['', '#000'], ['-white', '#fff']]) {
  const mark = renderMolecule({ preset: 'reference', fill });
  const base = `remotion/public/molecule-ref${suffix}`;
  write(`${base}.svg`, mark.svg);
  write(`${base}.bounds.json`, JSON.stringify({ seed: 1, preset: 'reference', bounds: mark.bounds }) + '\n');
  write(`remotion/public/lockup-ref${suffix}.svg`, renderLockup({ markSvg: mark.svg, bounds: mark.bounds, fontPath, fill }).lockup);
  if (!suffix) blackMark = mark;
}

write('renders/molecule/construction-ref.svg', renderConstruction({ theme: 'light' }).svg);
write('renders/molecule/construction-ref-dark.svg', renderConstruction({ theme: 'dark' }).svg);

// The web build (nix `src = ./web`) cannot see media/, so the navbar mark and
// the favicon are written under web/.
write('../web/assets/logo-mark.svg', blackMark.svg);
write('../web/static/favicon.svg', renderFavicon({ markSvg: blackMark.svg, bounds: blackMark.bounds }));
