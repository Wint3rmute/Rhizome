import { openNewDiagram } from "./helpers";
import { expect, type Locator, type Page, test } from "./fixtures";

// Arrow keys nudge the selection on the Modeling canvas: one step per press,
// rigidly across a multi-selection, one undo point per press — and never
// while the user is typing in the inspector.

async function createComponent(page: Page, label: string) {
  await page.getByRole("button", { name: "+ Component" }).click();
  const modal = page.getByTestId("create-component-modal");
  await expect(modal).toBeVisible();
  await modal.locator("#new-comp-name").fill(label);
  await modal.getByRole("button", { name: "Create definition" }).click();
  await expect(modal).toBeHidden();
  const canvas = page.getByTestId("diagram-canvas");
  await expect(canvas.getByText(label).first()).toBeVisible();
}

type Rect = { x: number; y: number; width: number; height: number };

// A node's label sits in the middle of its box, so the label's rect tracks
// the box's position exactly, on both axes — no need to read the transform.
async function boxOf(locator: Locator): Promise<Rect> {
  const box = await locator.boundingBox();
  if (!box) throw new Error("element has no bounding box");
  return box;
}

function centerOf(box: Rect) {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

// Clicks a node label / note. Their text is `pointer-events: none` (the
// surrounding box is the hit target), so a locator click would be rejected
// as "intercepted" — click the measured point instead.
async function clickBox(page: Page, box: Rect) {
  const point = centerOf(box);
  await page.mouse.click(point.x, point.y);
}

// Same, with Shift held to extend the selection. `page.mouse.click` has no
// `modifiers` option (only the high-level locator/page click APIs do), so the
// key is held across the raw click.
async function shiftClickBox(page: Page, box: Rect) {
  const point = centerOf(box);
  await page.keyboard.down("Shift");
  await page.mouse.click(point.x, point.y);
  await page.keyboard.up("Shift");
}

test("arrow keys move a multi-component selection rigidly", async ({
  page,
}) => {
  const canvas = await openNewDiagram(page, "E2E arrow nudge");
  await createComponent(page, "e2e-first");
  // Creating while a node is selected would nest the new one inside it, and a
  // child's moves are clamped to its parent — deselect first so the two are
  // siblings, then create the second. The click has to land low on the
  // canvas: the floating toolbar is anchored to the top edge and spans most
  // of its width, so a click near the top would hit the toolbar instead.
  await canvas.click({ position: { x: 20, y: 300 } });
  await createComponent(page, "e2e-second");

  // Both land on the viewport center, stacked. Drag the freshly created one
  // (on top, still selected) aside — the two labels have to be distinct
  // points for "rigidly" to mean anything.
  const stacked = await boxOf(canvas.getByText("e2e-second").first());
  const from = centerOf(stacked);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x - 150, from.y, { steps: 5 });
  await page.mouse.up();

  const first = await boxOf(canvas.getByText("e2e-first").first());
  const second = await boxOf(canvas.getByText("e2e-second").first());

  // Click the first, shift-click the second into the same selection.
  await clickBox(page, first);
  await shiftClickBox(page, second);
  // Sanity: the pair really is one two-node selection now.
  await expect(page.getByText("2 components selected.")).toBeVisible();

  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowUp");

  const firstMoved = await boxOf(canvas.getByText("e2e-first").first());
  const secondMoved = await boxOf(canvas.getByText("e2e-second").first());
  expect(firstMoved.x - first.x).toBeCloseTo(10, 0);
  expect(firstMoved.y - first.y).toBeCloseTo(-10, 0);
  expect(secondMoved.x - second.x).toBeCloseTo(10, 0);
  expect(secondMoved.y - second.y).toBeCloseTo(-10, 0);
  // Rigid: the offset between the two nodes is unchanged.
  expect(secondMoved.x - firstMoved.x - (second.x - first.x)).toBeCloseTo(0, 0);
  expect(secondMoved.y - firstMoved.y - (second.y - first.y)).toBeCloseTo(0, 0);
});

test("every arrow press is its own undo point", async ({ page }) => {
  const canvas = await openNewDiagram(page, "E2E arrow nudge");
  await createComponent(page, "e2e-undo");
  const label = canvas.getByText("e2e-undo").first();
  await clickBox(page, await boxOf(label));
  const start = await boxOf(label);

  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  expect((await boxOf(label)).x - start.x).toBeCloseTo(20, 0);

  // One press is one discrete gesture, so each needs its own undo — like a
  // drag, which records one point per gesture rather than per frame.
  await page.keyboard.press("Control+z");
  expect((await boxOf(label)).x - start.x).toBeCloseTo(10, 0);
  await page.keyboard.press("Control+z");
  expect((await boxOf(label)).x - start.x).toBeCloseTo(0, 0);
});
