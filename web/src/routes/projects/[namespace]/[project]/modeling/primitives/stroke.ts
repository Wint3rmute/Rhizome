// Geometry behind the canvas's drawing primitives (Outline, Pin, Crosshair,
// Route, GridPatterns in this folder). Every primitive keeps one contract, so the
// components built from them line up exactly at every zoom level and device
// pixel ratio without thinking about it:
//
//   1. A stroke is centred on the coordinate it draws. An outline of a box
//      runs along the box's edges (half the stroke inside, half outside), a
//      pin's square is centred on its point, a crosshair on its crossing.
//      Two shapes that share a coordinate share a centre line.
//   2. Nothing a primitive draws touches a clip edge. A <pattern> tile or
//      <marker> clips its content, so a stroke on its edge loses half its
//      width and shifts off its coordinate. Primitives keep strokes inside.
//   3. Strokes come in a few named weights (HAIRLINE, …) instead of ad hoc
//      numbers, so lines meant to match do.
//
// Draw with the primitives rather than raw <rect>/<path> strokes; describe
// shapes by the coordinates they mark (a box, a point, a distance outside
// an outline) and let these helpers place the stroke.

/** The canvas's standard 1px line: outlines, frames, grid lines, crosshairs. */
export const HAIRLINE = 1;
/** A line picked out from its hairline siblings (a selected connection). */
export const EMPHASIS = 1.5;
/** A transient marker meant to stand out (drop target, connection being drawn). */
export const BOLD = 2;
/** A frame that must be found at a glance on a busy view (a Flow step's
 * highlighted instances). */
export const SPOTLIGHT = 3;

/** An axis-aligned box in world units. */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The rect an outline runs along when it frames `box` at `offset` world
 * units outside the box's edges (negative: inside). Offset 0 is the box's own
 * outline. Its stroke is centred on this rect, so a frame at offset `d`
 * keeps a constant distance `d` between its centre line and the box's.
 */
export function outlineRect(box: Box, offset = 0): Box {
  return {
    x: box.x - offset,
    y: box.y - offset,
    width: box.width + 2 * offset,
    height: box.height + 2 * offset,
  };
}

/** Side of a pin: a port on a component's outline, or the end of a
 * connection in open space. */
export const PIN_SIZE = 7;

/** A `size`-wide square centred on (`cx`, `cy`). */
export function pinRect(cx: number, cy: number, size: number): Box {
  return { x: cx - size / 2, y: cy - size / 2, width: size, height: size };
}

/**
 * SVG path of a crosshair centred on (`cx`, `cy`) with four arms of `arm`
 * world units, drawn as two straight strokes through the centre so the arms
 * are equal and share the stroke's centre.
 */
export function crosshairPath(cx: number, cy: number, arm: number): string {
  const s = (n: number) => String(n);
  return (
    `M${s(cx - arm)} ${s(cy)}H${s(cx + arm)}` +
    `M${s(cx)} ${s(cy - arm)}V${s(cy + arm)}`
  );
}

/** A corner of a box. */
export type Corner = "top-left" | "top-right" | "bottom-left" | "bottom-right";

/**
 * A filled `size` square in `corner` of an outlined box, flush with the
 * outline's outer edge: it reaches half of `strokeWidth` past the box, so
 * the outline's stroke never peeks out around it.
 */
export function cornerSquare(
  box: Box,
  corner: Corner,
  size: number,
  strokeWidth = HAIRLINE,
): Box {
  const half = strokeWidth / 2;
  const full = size + half;
  const left = corner.endsWith("left");
  const top = corner.startsWith("top");
  return {
    x: left ? box.x - half : box.x + box.width - size,
    y: top ? box.y - half : box.y + box.height - size,
    width: full,
    height: full,
  };
}

/**
 * Where a tile of a repeating pattern should draw its lines, and how far to
 * shift the tile, so its lines land on world multiples of `size` while
 * staying clear of the tile's clipped edges (rule 2): lines run through the
 * tile's middle and the tile starts half a tile early. `parentSize` is the
 * size of the tile this pattern is nested in (0 when it fills the canvas).
 */
export function centredTile(
  size: number,
  parentSize = 0,
): { offset: number; linePosition: number } {
  const half = size / 2;
  return { offset: parentSize / 2 - half, linePosition: half };
}
