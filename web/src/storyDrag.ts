// Drags a splitter in a story the way a mouse does: press on its middle,
// move there in steps, release.
import { userEvent } from "storybook/test";

/** Drags `handle` to `to` (client coordinates; a missing one stays put). */
export async function dragTo(
  handle: Element,
  to: { x?: number; y?: number },
): Promise<void> {
  const box = handle.getBoundingClientRect();
  const fromX = box.left + box.width / 2;
  const fromY = box.top + box.height / 2;
  const toX = to.x ?? fromX;
  const toY = to.y ?? fromY;
  const at = (step: number) => ({
    clientX: fromX + ((toX - fromX) * step) / 5,
    clientY: fromY + ((toY - fromY) * step) / 5,
  });
  await userEvent.pointer([
    { keys: "[MouseLeft>]", target: handle, coords: at(0) },
    ...[1, 2, 3, 4, 5].map((step) => ({ target: handle, coords: at(step) })),
    { keys: "[/MouseLeft]", target: handle, coords: at(5) },
  ]);
}
