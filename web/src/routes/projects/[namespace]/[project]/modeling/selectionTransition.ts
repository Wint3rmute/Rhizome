// The select/deselect animation of a component's selection marks (the
// nested frames and the blue connect handles): they scale in from just
// inside their final size while fading in, and play it back on deselect.
// Used as a Svelte `transition:` directive; still under reduced motion.
import { cubicOut } from "svelte/easing";
import type { TransitionConfig } from "svelte/transition";

export const SELECTION_MARK_MS = 160;

export function selectionMark(
  _node: Element,
  { delay = 0 }: { delay?: number } = {},
): TransitionConfig {
  const still =
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  // Without `css`: Svelte calls Element.animate for it even at zero duration.
  if (still) return { duration: 0 };
  return {
    delay,
    duration: SELECTION_MARK_MS,
    easing: cubicOut,
    css: (t) =>
      `opacity: ${String(t)}; transform: scale(${String(0.94 + 0.06 * t)});`,
  };
}

// Stroke opacity of the inner selection frame. It shares the part outline's
// line-strong color, so at full opacity it read as a second identical
// outline; drawn lighter it stays visible in every theme yet distinct.
export const SELECTION_FRAME_OPACITY = 0.5;
