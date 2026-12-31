import assert from "node:assert/strict";
import test from "node:test";
import { CANVAS, SCREEN, revealCrop } from "../remotion/src/launch/script.ts";

test("the first crop matches the stage, then opens to the entire editor", () => {
  const stage = { scale: 2, x: -40, y: -1200 };
  const editor = { scale: 1.25, x: 200, y: -500 };
  const start = revealCrop(stage, editor, 0);
  for (const [x, y] of [
    [230, 890],
    [630, 990],
  ]) {
    assert.equal(
      ((editor.x + x * editor.scale - start.x) * CANVAS.width) / start.width,
      stage.x + x * stage.scale,
    );
    assert.equal(
      ((editor.y + y * editor.scale - start.y) * CANVAS.height) / start.height,
      stage.y + y * stage.scale,
    );
  }
  assert.deepEqual(revealCrop(stage, editor, 1), { x: 0, y: 0, ...SCREEN });
});
