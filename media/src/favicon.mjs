// favicon.mjs — browser-tab favicon from the molecule mark: the black mark's
// path on a white rounded square, centred on its bounds. One fixed look for every tab
// colour (a favicon cannot inherit the page's text colour).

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
