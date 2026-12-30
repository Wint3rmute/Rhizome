// The checkbox that verification pops onto a component's top-left corner.
import type { LabelLayout } from "rhizome";
import type { DiagramNode } from "../../../web/src/routes/projects/[namespace]/[project]/modeling/scene";
import { framesOf } from "../../remotion/src/launch/script";

/** The side of a checkbox on screen, in pixels of the video. */
const SIDE = 32;
const POP_FRAMES = framesOf(0.35);

/** 0 to 1, and a little past it on the way. */
const popped = (q: number): number => {
  const u = Math.min(1, q) - 1;
  return 1 + 3.2 * u ** 3 + 2.2 * u ** 2;
};

/**
 * The checkbox of `owner`, `since` frames after it was due, if it is. A camera
 * at `zoom` sees it, `inset` of its side in from the owner's corner.
 */
export function badge(
  owner: DiagramNode,
  since: number,
  zoom: number,
  inset: number,
  warning = false,
): DiagramNode[] {
  if (since <= 0) return [];
  const full = SIDE / zoom;
  const side = full * popped(since / POP_FRAMES);
  const layout: LabelLayout = {
    icon: { x: side * 0.1, y: side * 0.1, size: side * 0.8 },
    text: { x: side / 2, y: side / 2, anchor: "middle", font: 1 },
  };
  // A checkbox has no parent, name or dashes of its owner's.
  const { parentIndex: _, title: __, border: ___, ...plain } = owner;
  return [
    {
      ...plain,
      id: `badge:${owner.id}`,
      index: 10_000 + owner.index,
      label: "",
      icon: warning ? "triangle-exclamation-point" : "check",
      color: warning ? "amber" : "green",
      box: {
        ...owner.box,
        x: owner.box.x + full * inset - side / 2,
        y: owner.box.y + full * inset - side / 2,
        width: side,
        height: side,
      },
      labelTween: { from: layout, to: layout, t: 0 },
      ports: [],
    },
  ];
}
