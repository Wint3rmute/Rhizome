// Bounding box of one SVG text run (a nested <tspan>), in user units.
//
// `getBBox()` on a <tspan> is not portable: WebKit/Safari returns the box of
// the whole enclosing <text> (https://bugs.webkit.org/show_bug.cgi?id=211282),
// so an inline-code marker sized from it covered the entire note. The
// per-character extents of SVGTextContentElement are scoped to the run in
// every engine, so the run's box is their union.

/** The slice of `SVGTextContentElement` this module reads. */
export interface TextRun {
  getNumberOfChars(): number;
  getExtentOfChar(index: number): {
    x: number;
    y: number;
    width: number;
    height: number;
  };
}

export interface RunBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Union of the run's glyph extents, or `null` when it cannot be measured yet
 * (no characters, or the note is `display: none` and the engine throws).
 */
export function textRunBox(run: TextRun): RunBox | null {
  let n: number;
  try {
    n = run.getNumberOfChars();
  } catch {
    return null;
  }
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < n; i++) {
    let c;
    try {
      c = run.getExtentOfChar(i);
    } catch {
      return null;
    }
    x0 = Math.min(x0, c.x);
    y0 = Math.min(y0, c.y);
    x1 = Math.max(x1, c.x + c.width);
    y1 = Math.max(y1, c.y + c.height);
  }
  if (x0 === Infinity) return null;
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}
