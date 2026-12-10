// Zoom limits of every diagram canvas (modeling, explore, inventory, embeds).
// The single source of truth: wheel, pinch, toolbar and fit-to-view clamping
// all read these, so editing a value here changes them all, live under HMR.
//
// Zoom is the ratio of screen pixels to world units: 1 shows the diagram at
// its natural size, 2 doubles it. Strokes are drawn in world units (see
// modeling/primitives/stroke.ts), so a hairline is MAX_ZOOM px wide at the
// closest zoom.

/** Furthest the camera zooms out. */
export const MIN_ZOOM = 0.25;

/** Closest the camera zooms in. Tweak this to try out other limits. */
export const MAX_ZOOM = 16;

/**
 * Closest a fit-to-view zooms in, so fitting a tiny diagram (one component)
 * frames it at a readable size instead of blowing it up to MAX_ZOOM. Never
 * exceeds MAX_ZOOM.
 */
export const FIT_MAX_ZOOM = 4;

/** `zoom` limited to what the camera allows. */
export function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

/** `zoom` limited to what a fit-to-view allows. */
export function clampFitZoom(zoom: number): number {
  return Math.min(FIT_MAX_ZOOM, clampZoom(zoom));
}
