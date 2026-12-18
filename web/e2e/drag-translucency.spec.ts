import { onAppDialog, projectIdFromUrl } from "./helpers";
import { expect, type Locator, type Page, test } from "./fixtures";

// Dragging or resizing a component fades its body half-transparent (200ms
// each way), so the canvas behind stays readable while matching its size.
// Handles and selection frames stay solid; notes never fade.

async function openDiagram(page: Page) {
  await page.goto("/");
  const create = page.getByRole("button", { name: "New project" }).first();
  await expect(create).toBeVisible();
  await onAppDialog(page, "E2E drag translucency");
  await create.click();
  await expect(page).toHaveURL(/\/projects\/.+\/(code|overview)/);
  const tourDialog = page.locator(".tour-root").getByRole("dialog");
  await expect(tourDialog).toBeVisible();
  await tourDialog.getByRole("button", { name: "Skip" }).click();
  await expect(tourDialog).toBeHidden();
  const id = projectIdFromUrl(page);
  await page.goto(`/projects/${id}/modeling`);
  await expect(page.getByTestId("diagram-toolbar")).toBeVisible();
  const canvas = page.getByTestId("diagram-canvas");
  await expect(canvas).toBeVisible();
  return canvas;
}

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

async function boxOf(locator: Locator): Promise<Rect> {
  const box = await locator.boundingBox();
  if (!box) throw new Error("element has no bounding box");
  return box;
}

function centerOf(box: Rect) {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

// The label text is `pointer-events: none` (the box is the hit target), so a
// locator click would be rejected as intercepted — click the measured point.
async function clickBox(page: Page, box: Rect) {
  const point = centerOf(box);
  await page.mouse.click(point.x, point.y);
}

test("only sustained drags fade a component", async ({ page }) => {
  const canvas = await openDiagram(page);
  await createComponent(page, "e2e-ghost");

  const label = canvas.getByText("e2e-ghost").first();
  await clickBox(page, await boxOf(label));
  const body = canvas.getByTestId("diagram-node-box").first();
  await expect(body).not.toHaveAttribute("fill-opacity", "0.3");

  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  // End a short drag and start another before the first timer would fire.
  const first = centerOf(await boxOf(label));
  await page.mouse.move(first.x, first.y);
  await page.mouse.down();
  await page.mouse.move(first.x + 40, first.y);
  await page.clock.fastForward(250);
  expect(await body.getAttribute("fill-opacity")).not.toBe("0.3");
  await page.mouse.up();

  const from = centerOf(await boxOf(label));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 80, from.y + 40, { steps: 5 });

  await page.clock.fastForward(499);
  expect(await body.getAttribute("fill-opacity")).not.toBe("0.3");
  await page.clock.fastForward(1);
  await expect(body).toHaveAttribute("fill-opacity", "0.3");

  await page.mouse.up();
  // The attribute leaves at once; the 200ms CSS transition fades it back.
  await expect(body).not.toHaveAttribute("fill-opacity", "0.3");
});

test("dragging a nested component also fades its parent", async ({ page }) => {
  const canvas = await openDiagram(page);
  await createComponent(page, "e2e-parent");
  // Creating while a node is selected nests the new one inside it.
  await clickBox(page, await boxOf(canvas.getByText("e2e-parent").first()));
  await createComponent(page, "e2e-child");

  // Select just the child, then drag it: child and parent fade together so
  // the parent body does not hide the grid lines the drag aligns to.
  await clickBox(page, await boxOf(canvas.getByText("e2e-child").first()));
  const childBody = canvas
    .locator('[data-testid="diagram-node"]', { hasText: "e2e-child" })
    .getByTestId("diagram-node-box");
  const parentBody = canvas
    .locator('[data-testid="diagram-node"]', { hasText: "e2e-parent" })
    .getByTestId("diagram-node-box");
  const grab = centerOf(await boxOf(canvas.getByText("e2e-child").first()));
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.mouse.move(grab.x + 40, grab.y + 20, { steps: 5 });

  await expect(childBody).toHaveAttribute("fill-opacity", "0.3");
  await expect(parentBody).toHaveAttribute("fill-opacity", "0.3");

  await page.mouse.up();
  await expect(childBody).not.toHaveAttribute("fill-opacity", "0.3");
  await expect(parentBody).not.toHaveAttribute("fill-opacity", "0.3");
});

test("only the dragged selection fades, siblings stay solid", async ({
  page,
}) => {
  const canvas = await openDiagram(page);
  await createComponent(page, "e2e-first");
  // Creating while a node is selected would nest the new one inside it —
  // deselect first so the two are siblings (click low: the floating toolbar
  // spans most of the top edge).
  await canvas.click({ position: { x: 20, y: 300 } });
  await createComponent(page, "e2e-second");

  // Drag the freshly created one (on top, still selected) aside so the two
  // labels are distinct points.
  const stacked = await boxOf(canvas.getByText("e2e-second").first());
  const from = centerOf(stacked);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x - 150, from.y, { steps: 5 });
  await page.mouse.up();

  // Select only the first, then drag it: the second must stay solid.
  await clickBox(page, await boxOf(canvas.getByText("e2e-first").first()));
  const firstBody = canvas
    .locator('[data-testid="diagram-node"]', { hasText: "e2e-first" })
    .getByTestId("diagram-node-box");
  const secondBody = canvas
    .locator('[data-testid="diagram-node"]', { hasText: "e2e-second" })
    .getByTestId("diagram-node-box");
  const grab = centerOf(await boxOf(canvas.getByText("e2e-first").first()));
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.mouse.move(grab.x + 60, grab.y, { steps: 5 });

  await expect(firstBody).toHaveAttribute("fill-opacity", "0.3");
  await expect(secondBody).not.toHaveAttribute("fill-opacity", "0.3");

  await page.mouse.up();
  await expect(firstBody).not.toHaveAttribute("fill-opacity", "0.3");
});
