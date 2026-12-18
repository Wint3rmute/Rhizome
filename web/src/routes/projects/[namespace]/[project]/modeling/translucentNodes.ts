// Which diagram nodes go half-transparent while a move/resize gesture runs:
// the nodes the gesture transforms (the whole dragged or resized selection)
// plus all of their ancestors — a parent body would otherwise hide the grid
// lines the gesture is aligning to. Notes are out of scope — only components
// fade.
//
// Fading lives on DiagramNodeBody's body rect fill (the 1px border stays
// solid), with a 200ms CSS transition both ways. Icon, label, selection
// frames and handles stay solid; the tween-driven opacity on the outer node
// group is untouched, so view transitions keep their own clock.
/** Ghost fill: the dragged/resized body obstructs less. */
export const TRANSLUCENT_NODE_OPACITY = 0.3;
/** Keep short drags opaque. Resizing still fades immediately. */
export const DRAG_FADE_DELAY_MS = 500;
/** Fade time each way, matching the gesture's feel. */
export const TRANSLUCENT_TRANSITION_MS = 200;

/**
 * Minimal shape of ModelingPage's Interaction needed here (structural, so
 * the page's richer records assign without importing the page). A single
 * object type with optional snapshots keeps every ModelingPage variant
 * assignable and preserves narrowing — a `| { type: string }` catch-all
 * would swallow the "dragging"/"resizing" literals and leave
 * `interaction.startPositions` unresolvable.
 */
export interface DragResizeInteraction {
  type: string;
  startPositions?: Record<number, unknown>;
  startBoxes?: Record<number, unknown>;
  [key: string]: unknown;
}

/** Indexes of the nodes a move/resize gesture is transforming right now:
 * the dragged/resized selection plus every ancestor, so no parent body
 * hides the grid behind the gesture. `parentOf` is the page's lookup;
 * unknown indexes simply contribute no ancestors. */
export function translucentNodeIds(
  interaction: DragResizeInteraction,
  parentOf: (index: number) => number | undefined = () => undefined,
): ReadonlySet<number> {
  const positions =
    interaction.type === "dragging" ? interaction.startPositions : undefined;
  const boxes =
    interaction.type === "resizing" ? interaction.startBoxes : undefined;
  const roots =
    positions !== undefined
      ? Object.keys(positions).map((key) => Number(key))
      : boxes !== undefined
        ? Object.keys(boxes).map((key) => Number(key))
        : [];
  const ids = new Set<number>();
  for (const root of roots) {
    // Walk up the containment chain; the visited set doubles as a
    // cycle guard so a corrupt model can't hang the canvas.
    let current: number | undefined = root;
    while (current !== undefined && !ids.has(current)) {
      ids.add(current);
      current = parentOf(current);
    }
  }
  return ids;
}
