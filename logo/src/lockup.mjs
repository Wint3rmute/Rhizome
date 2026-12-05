// lockup.mjs — "<mark> Rhizome" lockup: paper.js mark + Inter Display Bold wordmark as outlines.
// Text is converted to paths (opentype.js) so the SVG needs no webfont —
// what you see in resvg/browser is the final artifact.
//
// `renderLockup` is the pure function (used by gen-all.mjs); the CLI below
// writes two stages, review each:
//   <out>-text.svg  ... wordmark outlines alone, tight viewBox
//   <out>.svg       ... final lockup: mark + gap + wordmark
// (mark-alone stage is the input --mark file itself)
//
//   node src/lockup.mjs --mark renders/paper-rhizome-001.svg --out renders/lockup-001.svg
//   node src/lockup.mjs --mark renders/paper-rhizome-001.svg --text Rhizome

import pkg from 'opentype.js';
import fs from 'node:fs';

const { parse: parseFont, Path: OPath } = pkg;

const MARK_BOX = 512; // paper-rhizome viewBox is 512

/**
 * @param {object} o
 * @param {string} o.markSvg the mark's SVG source
 * @param {{x:number,y:number,w:number,h:number}|null} [o.bounds] measured content bounds (else `pad` fallback)
 * @param {string} o.fontPath Inter Display Bold TTF
 * @param {string} [o.fill] '#fff' for the dark-background variant
 * @returns {{ lockup: string, textOnly: string }}
 */
export function renderLockup({
  markSvg,
  bounds = null,
  fontPath,
  text = 'Rhizome',
  fill = '#000',
  fontSize = 200,
  tracking = -15, // font units per glyph, tightened for logo feel
  gapFactor = 0.42, // × cap-height
  iconFactor = 1.18, // icon content height × cap-height
  contentPad = 8, // extra optical inset around measured bounds (units)
}) {
  const fontBuf = fs.readFileSync(fontPath);
  const font = parseFont(fontBuf.buffer.slice(fontBuf.byteOffset, fontBuf.byteOffset + fontBuf.byteLength));
  const upm = font.unitsPerEm;
  const capH = ((font.tables.os2 && font.tables.os2.sCapHeight) || 0.71 * upm) * (fontSize / upm);

  // --- wordmark outlines, baseline at y=0, starting x=0 ---
  // NOTE: font.getPath() runs full GSUB shaping, which crashed on Roboto's ccmp lookup
  // (opentype.js lacks substFormat 2). Manual per-glyph layout avoids shaping entirely.
  const scale = fontSize / upm;
  const tp = new OPath();
  let penX = 0;
  let prevGlyph = null;
  for (const ch of text) {
    const g = font.charToGlyph(ch);
    if (prevGlyph) penX += font.getKerningValue(prevGlyph, g) * scale;
    tp.extend(g.getPath(penX, 0, fontSize));
    penX += (g.advanceWidth + tracking) * scale;
    prevGlyph = g;
  }
  const tb = tp.getBoundingBox();
  const textD = tp.toPathData(2);

  // --- mark: extract inner markup from its <svg> wrapper ---
  const svgOpen = markSvg.indexOf('<svg');
  const inner = markSvg.slice(markSvg.indexOf('>', svgOpen) + 1, markSvg.lastIndexOf('</svg>'));
  const mb = bounds ?? { x: contentPad, y: contentPad, w: MARK_BOX - 2 * contentPad, h: MARK_BOX - 2 * contentPad };

  // --- layout: icon content height = iconFactor × capH, content center on cap middle ---
  const s = (iconFactor * capH) / mb.h;
  const gap = gapFactor * capH;
  const capMid = -capH / 2;
  const ccy = mb.y + mb.h / 2;
  const iconLeft = -mb.x * s; // content left edge lands at x=0
  const iconTop = capMid - ccy * s;
  const textX = mb.w * s + gap;

  // tight viewBox around real content
  const top = Math.min(iconTop + mb.y * s, tb.y1);
  const bot = Math.max(iconTop + (mb.y + mb.h) * s, tb.y2);
  const right = textX + tb.x2;
  const padOut = 0.08 * capH;
  const vx = -padOut, vy = top - padOut, vw = right + 2 * padOut, vh = bot - top + 2 * padOut;

  const fmt = (n) => +n.toFixed(2);
  const lockup =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${fmt(vx)} ${fmt(vy)} ${fmt(vw)} ${fmt(vh)}">\n` +
    `<g transform="translate(${fmt(iconLeft)} ${fmt(iconTop)}) scale(${s.toFixed(4)})" fill="${fill}" stroke="${fill}">${inner}</g>\n` +
    `<g transform="translate(${fmt(textX)} 0)"><path d="${textD}" fill="${fill}"/></g>\n` +
    `</svg>\n`;

  const textOnly =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${fmt(tb.x1 - padOut)} ${fmt(tb.y1 - padOut)} ${fmt(tb.x2 - tb.x1 + 2 * padOut)} ${fmt(tb.y2 - tb.y1 + 2 * padOut)}">\n` +
    `<path d="${textD}" fill="${fill}"/>\n</svg>\n`;

  return { lockup, textOnly };
}

// ------------------------------------------------------------------ CLI ---
const isCLI = typeof process !== 'undefined' && process.argv && import.meta.url === `file://${process.argv[1]}`;
if (isCLI) {
  const args = process.argv.slice(2);
  const get = (k, d) => {
    const i = args.indexOf(`--${k}`);
    return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : d;
  };
  const markPath = get('mark', 'renders/paper-rhizome-001.svg');
  const outPath = get('out', 'renders/lockup-001.svg');
  // Inter Display Bold comes from nixpkgs: the `assets` task in nix/tasks.nix exports WORDMARK_FONT.
  const fontPath = get('font', process.env.WORDMARK_FONT);
  if (!fontPath) {
    console.error('No font: set WORDMARK_FONT (`nix run .#assets` sets it) or pass --font <path-to-InterDisplay-Bold.ttf>');
    process.exit(1);
  }
  let bounds = null;
  try {
    bounds = JSON.parse(fs.readFileSync(markPath.replace(/\.svg$/, '.bounds.json'), 'utf8')).bounds;
  } catch { /* hand-made mark without metadata */ }
  const { lockup, textOnly } = renderLockup({
    markSvg: fs.readFileSync(markPath, 'utf8'),
    bounds,
    fontPath,
    text: get('text', 'Rhizome'),
    fill: get('fill', '#000'),
    fontSize: parseFloat(get('font-size', '200')),
    tracking: parseFloat(get('tracking', '-15')),
    gapFactor: parseFloat(get('gap', '0.42')),
    iconFactor: parseFloat(get('icon', '1.18')),
    contentPad: parseFloat(get('pad', '8')),
  });
  const textPath = outPath.replace(/\.svg$/, '-text.svg');
  fs.writeFileSync(outPath, lockup);
  fs.writeFileSync(textPath, textOnly);
  console.log(`wrote ${outPath}`);
  console.log(`wrote ${textPath} (wordmark stage)`);
}
