// Which diagram nodes go half-transparent while a move/resize gesture runs:
// the nodes the gesture transforms (the whole dragged or resized selection)
// plus all of their ancestors — a parent body would otherwise hide the grid
// lines the gesture is aligning to. Notes are out of scope — only components
// fade.
//
// Fading lives on DiagramNodeBody's root (the body rect with its icon and
// label), with a 200ms CSS transition both ways. The tween-driven opacity on
// the outer node group is untouched, so view transitions keep their own
// clock; handles and selection frames stay solid so the gesture stays
// grabbable.
/** Half-transparent: the dragged/resized body obstructs less. */
export const TRANSLUCENT_NODE_OPACITY = 0.5;
/** Fade time each way, matching the gesture's feel. */
export const TRANSLUCENT_TRANSITION_MS = 200;

/**
 * Minimal shape of ModelingPage's Interaction needed here (structural, so
 * the page's richer records assign without importing the page).
 */
export type DragResizeInteraction =
  | { type: "dragging"; startPositions: Record<number, unknown> }
  | { type: "resizing"; startBoxes: Record<number, unknown> }
  | { type: string };

/** Indexes of the nodes a move/resize gesture is transforming right now:
 * the dragged/resized selection plus every ancestor, so no parent body
 * hides the grid behind the gesture. `parentOf` is the page's lookup;
 * unknown indexes simply contribute no ancestors. */
export function translucentNodeIds(
  interaction: DragResizeInteraction,
  parentOf: (index: number) => number | undefined = () => undefined,
): ReadonlySet<number> {
  const roots =
    interaction.type === "dragging"
      ? Object.keys(interaction.startPositions).map(Number)
      : interaction.type === "resizing"
        ? Object.keys(interaction.startBoxes).map(Number)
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
