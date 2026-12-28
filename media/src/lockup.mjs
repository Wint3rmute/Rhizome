// lockup.mjs — "<mark> Rhizome" lockup: paper.js mark + Inter Display Bold wordmark as outlines.
// Text is converted to paths (opentype.js) so the SVG needs no webfont —
// what you see in resvg/browser is the final artifact.

import pkg from 'opentype.js';
import fs from 'node:fs';

const { parse: parseFont, Path: OPath } = pkg;

/**
 * @param {object} o
 * @param {string} o.markSvg the mark's SVG source
 * @param {{x:number,y:number,w:number,h:number}} o.bounds measured content bounds
 * @param {string} o.fontPath Inter Display Bold TTF
 * @param {string} [o.fill] '#fff' for the dark-background variant
 * @returns {string} the SVG
 */
export function renderLockup({
  markSvg,
  bounds,
  fontPath,
  text = 'Rhizome',
  fill = '#000',
  fontSize = 200,
  tracking = -15, // font units per glyph, tightened for logo feel
  gapFactor = 0.42, // × cap-height
  iconFactor = 1.18, // icon content height × cap-height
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

  // --- layout: icon content height = iconFactor × capH, content center on cap middle ---
  const s = (iconFactor * capH) / bounds.h;
  const gap = gapFactor * capH;
  const capMid = -capH / 2;
  const ccy = bounds.y + bounds.h / 2;
  const iconLeft = -bounds.x * s; // content left edge lands at x=0
  const iconTop = capMid - ccy * s;
  const textX = bounds.w * s + gap;

  // tight viewBox around real content
  const top = Math.min(iconTop + bounds.y * s, tb.y1);
  const bot = Math.max(iconTop + (bounds.y + bounds.h) * s, tb.y2);
  const right = textX + tb.x2;
  const padOut = 0.08 * capH;
  const vx = -padOut, vy = top - padOut, vw = right + 2 * padOut, vh = bot - top + 2 * padOut;

  const fmt = (n) => +n.toFixed(2);
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${fmt(vx)} ${fmt(vy)} ${fmt(vw)} ${fmt(vh)}">\n` +
    `<g transform="translate(${fmt(iconLeft)} ${fmt(iconTop)}) scale(${s.toFixed(4)})" fill="${fill}" stroke="${fill}">${inner}</g>\n` +
    `<g transform="translate(${fmt(textX)} 0)"><path d="${textD}" fill="${fill}"/></g>\n` +
    `</svg>\n`
  );
}
