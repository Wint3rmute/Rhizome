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
