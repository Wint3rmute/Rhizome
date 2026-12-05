// favicon.mjs — browser-tab favicon from the molecule mark: the black mark's
// path on a white rounded square, centred on its bounds. One fixed look for every tab
// colour (a favicon cannot inherit the page's text colour).
//
// `renderFavicon` is the pure function (used by gen-all.mjs); the CLI wraps it:
//   node src/favicon.mjs --mark remotion/public/molecule-ref.svg --out ../web/static/favicon.svg

import fs from 'node:fs';

/**
 * @param {object} o
 * @param {string} o.markSvg the black mark's SVG source
 * @param {{x:number,y:number,w:number,h:number}} o.bounds measured content bounds
 * @param {number} [o.pad] fraction of the side kept clear
 * @param {number} [o.radius] corner radius, fraction of the side (as the original favicon)
 */
export function renderFavicon({ markSvg, bounds: { x, y, w, h }, pad = 0.095, radius = 0.094 }) {
  const d = /<path d="([^"]+)"/.exec(markSvg)?.[1];
  if (!d) throw new Error('No <path d="..."> found in the mark SVG');
  const side = Math.max(w, h) * (1 + 2 * pad);
  const r = (n) => +n.toFixed(2);
  const vx = r(x + w / 2 - side / 2);
  const vy = r(y + h / 2 - side / 2);
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vx} ${vy} ${r(side)} ${r(side)}">
<rect x="${vx}" y="${vy}" width="${r(side)}" height="${r(side)}" rx="${r(side * radius)}" fill="#fff"/>
<path d="${d}" fill="#000"/>
</svg>
`;
}

// ------------------------------------------------------------------ CLI ---
const isCLI = typeof process !== 'undefined' && process.argv && import.meta.url === `file://${process.argv[1]}`;
if (isCLI) {
  const args = process.argv.slice(2);
  const get = (k, d) => {
    const i = args.indexOf(`--${k}`);
    return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : d;
  };
  const markPath = get('mark', 'remotion/public/molecule-ref.svg');
  const boundsPath = get('bounds', markPath.replace(/\.svg$/, '.bounds.json'));
  const outPath = get('out', 'favicon.svg');
  fs.writeFileSync(
    outPath,
    renderFavicon({
      markSvg: fs.readFileSync(markPath, 'utf8'),
      bounds: JSON.parse(fs.readFileSync(boundsPath, 'utf8')).bounds,
      pad: parseFloat(get('pad', '0.095')),
      radius: parseFloat(get('radius', '0.094')),
    }),
  );
  console.log(`wrote ${outPath}`);
}
