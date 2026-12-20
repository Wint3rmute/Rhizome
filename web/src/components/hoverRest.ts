/**
 * How long the pointer has to rest on something before its popup (a
 * component's documentation, a comment thread) opens, so sweeping the
 * pointer across a diagram doesn't flash popups along the way.
 */
export const HOVER_REST_MS = 500;

/**
 * The diagram camera's zoom (screen pixels per diagram unit) at a pointer
 * event on a diagram element: what a popup's line to the cursor scales by
 * to stay a diagram hairline. 1 when the target isn't drawn in SVG.
 */
export function screenZoom(event: Event): number {
  const target = event.currentTarget;
  if (!(target instanceof SVGGraphicsElement)) return 1;
  return target.getScreenCTM()?.a ?? 1;
}
