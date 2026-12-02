// Which diagram nodes go half-transparent while a move/resize gesture runs:
// exactly the nodes the gesture transforms (the whole dragged or resized
// selection), so the canvas behind them stays readable while matching their
// size. Notes are out of scope — only components fade.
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

/** Indexes of the nodes a move/resize gesture is transforming right now. */
export function translucentNodeIds(
  interaction: DragResizeInteraction,
): ReadonlySet<number> {
  if (interaction.type === "dragging") {
    return new Set(Object.keys(interaction.startPositions).map(Number));
  }
  if (interaction.type === "resizing") {
    return new Set(Object.keys(interaction.startBoxes).map(Number));
  }
  return new Set();
}
