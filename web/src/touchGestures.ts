// Touch input shared by the pannable diagram canvases. One finger arrives as
// ordinary pointer events, which each canvas handles like a mouse; this module
// adds what a mouse has no equivalent for.

import { clampZoom } from "./zoom";

export interface Point {
  x: number;
  y: number;
}

/** Where two fingers are, relative to the canvas's top-left corner. */
export type Fingers = readonly [Point, Point];

export interface Camera {
  x: number;
  y: number;
  zoom: number;
}

/** How far a finger may wobble, in screen pixels, and still be a tap. */
const TAP_SLOP = 8;

/** Whether a finger pressed at `from` has moved far enough to be a drag. */
export function pressMoved(from: Point, to: Point): boolean {
  return Math.hypot(to.x - from.x, to.y - from.y) > TAP_SLOP;
}

const middle = ([a, b]: Fingers): Point => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2,
});

const spread = ([a, b]: Fingers): number => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * The camera after two fingers move from `from` to `to`: the point of the
 * diagram between them stays between them, and the zoom follows their spread.
 */
export function pinchCamera(
  camera: Camera,
  from: Fingers,
  to: Fingers,
): Camera {
  const before = middle(from);
  const after = middle(to);
  const zoom = clampZoom(
    camera.zoom * (spread(from) > 0 ? spread(to) / spread(from) : 1),
  );
  return {
    x: camera.x + before.x / camera.zoom - after.x / zoom,
    y: camera.y + before.y / camera.zoom - after.y / zoom,
    zoom,
  };
}

/**
 * Attachment for a canvas's `<svg>`: two fingers pinch, and nothing below the
 * canvas hears from them while they do. `onInterrupt` ends whatever a single
 * finger had started (a second finger landed, the browser took the pointer
 * away, or a long press opened a menu).
 */
export function touchGestures({
  onPinch,
  onInterrupt,
}: {
  onPinch: (from: Fingers, to: Fingers) => void;
  onInterrupt: () => void;
}): (node: SVGSVGElement) => () => void {
  return (node) => {
    const fingers = new Map<number, Point>();
    // Stays set until every finger is up, so the one left after a pinch
    // doesn't start moving things.
    let pinching = false;

    const at = (event: PointerEvent): Point => {
      const rect = node.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };
    const pair = (): Fingers | null => {
      const [first, second] = fingers.values();
      return first && second ? [first, second] : null;
    };

    function down(event: PointerEvent): void {
      if (event.pointerType !== "touch") return;
      // A primary pointer is the only finger on the screen: forget any whose
      // release never reached us.
      if (event.isPrimary) {
        fingers.clear();
        pinching = false;
      }
      fingers.set(event.pointerId, at(event));
      if (fingers.size < 2) return;
      if (!pinching) onInterrupt();
      pinching = true;
      event.stopPropagation();
    }

    function move(event: PointerEvent): void {
      if (!fingers.has(event.pointerId)) return;
      const from = pair();
      fingers.set(event.pointerId, at(event));
      if (!pinching) return;
      event.stopPropagation();
      const to = pair();
      if (from && to) onPinch(from, to);
    }

    function up(event: PointerEvent): void {
      if (!fingers.delete(event.pointerId) || !pinching) return;
      event.stopPropagation();
    }

    function cancel(event: PointerEvent): void {
      if (!fingers.delete(event.pointerId)) return;
      onInterrupt();
    }

    const options = { capture: true };
    node.addEventListener("pointerdown", down, options);
    node.addEventListener("pointermove", move, options);
    node.addEventListener("pointerup", up, options);
    node.addEventListener("pointercancel", cancel, options);
    node.addEventListener("contextmenu", onInterrupt, options);
    return () => {
      node.removeEventListener("pointerdown", down, options);
      node.removeEventListener("pointermove", move, options);
      node.removeEventListener("pointerup", up, options);
      node.removeEventListener("pointercancel", cancel, options);
      node.removeEventListener("contextmenu", onInterrupt, options);
    };
  };
}
