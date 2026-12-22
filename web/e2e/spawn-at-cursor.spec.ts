import { openNewDiagram } from "./helpers";
import { expect, type Locator, test } from "./fixtures";

// Entities spawned by a keyboard shortcut land under the pointer, so a
// keyboard-driven workflow never has to interleave mouse placement: the
// pointer is aimed once, then every `N` drops a note right there.

// A point in the lower-left quadrant of the canvas, as screen coordinates —
// far from the viewport center, so "placed at the center" and "placed under
// the pointer" can never be confused.
async function offCenterPoint(canvas: Locator) {
  const box = await canvas.boundingBox();
  if (!box) throw new Error("canvas has no bounding box");
  return { x: box.x + box.width * 0.25, y: box.y + box.height * 0.7 };
}

// Where an annotation's text lands for a given anchor point: the anchor is
// the first line's baseline start, i.e. the text's bottom-left corner.
// `-1` precision = a 5px budget, which covers the font's descender below
// the baseline and the glyph side bearing left of the anchor.
function expectNoteAnchor(
  textBox: { x: number; y: number; height: number },
  anchor: { x: number; y: number },
) {
  expect(textBox.x).toBeCloseTo(anchor.x, -1);
  expect(textBox.y + textBox.height).toBeCloseTo(anchor.y, -1);
}

test("N spawns an annotation under the pointer", async ({ page }) => {
  const canvas = await openNewDiagram(page, "E2E spawn cursor");
  const point = await offCenterPoint(canvas);
  await page.mouse.move(point.x, point.y);
  await page.keyboard.press("n");

  const note = canvas.getByText("New note");
  await expect(note).toBeVisible();
  const textBox = await note.boundingBox();
  if (!textBox) throw new Error("annotation text has no bounding box");
  expectNoteAnchor(textBox, point);
});

test("pointer off the canvas falls back to the viewport center", async ({
  page,
}) => {
  const canvas = await openNewDiagram(page, "E2E spawn cursor");
  const box = await canvas.boundingBox();
  if (!box) throw new Error("canvas has no bounding box");
  const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  // Leave the canvas: with the pointer over the sidebar there is no cursor
  // to place under, so the entity lands where the user is looking instead.
  await page.mouse.move(center.x, center.y);
  await page.mouse.move(0, 0);
  await page.keyboard.press("n");

  const textBox = await canvas.getByText("New note").boundingBox();
  if (!textBox) throw new Error("annotation text has no bounding box");
  expectNoteAnchor(textBox, center);
});
