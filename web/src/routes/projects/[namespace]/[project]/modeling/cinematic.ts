// Cinematic view: orthographic tilt + extruded slabs for gallery-style
// diagrams.
//
// Defaults for the Viewer section (modeling inspector, under Filters).
// The tilt lands on the canvas <svg> as CSS vars (see `.diagram-cinematic`
// in app.css); the slab offset is geometry (see `slabOffset`).
//
// No `perspective`: without it the tilt is orthographic (no vanishing
// point).

/** Master switch: set true to preview the tilt in modeling/. */
export const CINEMATIC_ENABLED = false;

/** Tilt around the X axis (foreshorten). 54-60deg reads like the reference. */
export const CINEMATIC_ROTATE_X_DEG = 45;

/** Spin in the plane. 45deg is true isometric; 0 keeps diagram north up. */
export const CINEMATIC_ROTATE_Z_DEG = 45;

/** Uniform scale after the tilt (compensate for the foreshorten). */
export const CINEMATIC_SCALE = 1;

/** Fake extrusion: slab offset that reads as the block's side. */
export const CINEMATIC_DEPTH_PX = 5;

/** Slab opacity (0 invisible, 1 opaque). */
export const CINEMATIC_SLAB_OPACITY = 0.15;

/**
 * The cinematic presentation state as one composite object. Pages hold it
 * in a single `$state` (e.g. `let cinematic = $state({...DEFAULT_CINEMATIC})`)
 * and bind the Viewer panel straight into its fields — Svelte 5 tracks
 * each field read granularly, so this re-renders no more than six
 * separate `$state`s would. Spread the default per holder: the values are
 * primitives, so a spread is a fully independent copy.
 */
export interface CinematicOptions {
  enabled: boolean;
  rotateX: number;
  rotateZ: number;
  scale: number;
  depth: number;
  slabOpacity: number;
}

/** Fresh defaults for one holder (spread, don't share). */
export const DEFAULT_CINEMATIC: CinematicOptions = {
  enabled: CINEMATIC_ENABLED,
  rotateX: CINEMATIC_ROTATE_X_DEG,
  rotateZ: CINEMATIC_ROTATE_Z_DEG,
  scale: CINEMATIC_SCALE,
  depth: CINEMATIC_DEPTH_PX,
  slabOpacity: CINEMATIC_SLAB_OPACITY,
};

/**
 * Slab offset in flat diagram space for a Z spin (deg): the base
 * straight-down offset counter-rotated by the spin, so the canvas tilt
 * lands the extrusion straight down on screen at any spin.
 */
export function slabOffset(
  depthPx: number,
  spinDeg: number,
): { x: number; y: number } {
  const rad = (spinDeg * Math.PI) / 180;
  return { x: depthPx * Math.sin(rad), y: depthPx * Math.cos(rad) };
}

/** Axis-aligned rectangle in diagram (world) coordinates. */
export interface WorldRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Smallest foreshorten factor we invert, so a near edge-on tilt stays finite. */
const MIN_FORESHORTEN = 0.05;

/**
 * The world rectangle the background grid must fill so it still covers the
 * whole viewport under the cinematic transform.
 *
 * The tilt rotates the whole <svg> about its centre (`rotateX · rotateZ ·
 * scale`, no perspective), so on screen the flat viewBox becomes a rotated,
 * foreshortened parallelogram and a grid sized to the viewBox leaves the
 * corners of the viewport empty. The screen is the viewBox through an
 * affine map, so we push the four viewport corners back through its inverse
 * onto the diagram plane and return their bounding box. With the mode off
 * (or an identity tilt) this is exactly the viewBox rect.
 */
export function cinematicCoverRect(
  view: WorldRect,
  options: Pick<CinematicOptions, "enabled" | "rotateX" | "rotateZ" | "scale">,
): WorldRect {
  if (!options.enabled) return view;
  const rx = (options.rotateX * Math.PI) / 180;
  const rz = (options.rotateZ * Math.PI) / 180;
  const foreshorten = Math.max(Math.abs(Math.cos(rx)), MIN_FORESHORTEN);
  const scale = Math.max(Math.abs(options.scale), 0.01);
  const cos = Math.cos(rz);
  const sin = Math.sin(rz);
  const cx = view.x + view.width / 2;
  const cy = view.y + view.height / 2;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const hw = view.width / 2;
  const hh = view.height / 2;
  const corners: { sx: number; sy: number }[] = [
    { sx: -hw, sy: -hh },
    { sx: hw, sy: -hh },
    { sx: hw, sy: hh },
    { sx: -hw, sy: hh },
  ];
  for (const { sx, sy } of corners) {
    // Forward map is screen = scale · diag(1, foreshorten) · Rz(world).
    const ux = sx / scale;
    const uy = sy / scale / foreshorten;
    // Rz⁻¹
    const wx = ux * cos + uy * sin;
    const wy = -ux * sin + uy * cos;
    minX = Math.min(minX, wx);
    maxX = Math.max(maxX, wx);
    minY = Math.min(minY, wy);
    maxY = Math.max(maxY, wy);
  }
  // Never shrink below the flat viewBox (large scale / odd angles).
  const x0 = Math.min(cx + minX, view.x);
  const y0 = Math.min(cy + minY, view.y);
  const x1 = Math.max(cx + maxX, view.x + view.width);
  const y1 = Math.max(cy + maxY, view.y + view.height);
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}
