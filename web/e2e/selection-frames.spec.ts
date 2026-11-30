import { expect, type Page, test } from "@playwright/test";
import { createNewProject } from "./helpers";

// Selecting a component draws two nested frames around it, which scale and
// fade in; deselecting reverses them. The part itself keeps its configured
// colour while selected: selection never recolours the outline.

async function addComponent(page: Page, label: string): Promise<void> {
  await page.getByRole("button", { name: "+ Component" }).click();
  const modal = page.getByTestId("create-component-modal");
  await modal.locator("#new-comp-name").fill(label);
  await modal.getByRole("button", { name: "Create Definition" }).click();
  await expect(modal).toBeHidden();
}

/** Running Web Animations on the selection frames (Svelte's transitions). */
async function frameAnimations(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      [
        ...document.querySelectorAll('[data-testid="diagram-selection-frame"]'),
      ].flatMap((frame) => frame.getAnimations()).length,
  );
}

test("selection frames animate in and out, and the outline keeps its colour", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E selection frames");
  await page.goto(`/projects/${id}/modeling`);
  await expect(page.getByTestId("diagram-toolbar")).toBeVisible();
  await addComponent(page, "framed");

  const canvas = page.getByTestId("diagram-canvas");
  const frames = canvas.getByTestId("diagram-selection-frame");
  // A new component comes in selected; give it a colour, then deselect by
  // clicking empty canvas (bottom-left, clear of the toasts).
  await expect(page.getByTestId("node-inspector")).toBeVisible();
  await page.locator("#comp-color-input").selectOption("amber");
  const box = await canvas.boundingBox();
  if (!box) throw new Error("no canvas box");
  await page.mouse.click(box.x + 60, box.y + box.height - 60);
  await expect(frames).toHaveCount(0);

  // Select: both frames appear, animating, around an amber outline.
  // The label ignores the pointer, so click the node through its centre.
  const node = await canvas.getByText("framed").first().boundingBox();
  if (!node) throw new Error("no node box");
  await page.mouse.click(node.x + node.width / 2, node.y + node.height / 2);
  await expect(frames).toHaveCount(2);
  expect(await frameAnimations(page)).toBeGreaterThan(0);
  await expect(canvas.locator('rect[stroke="var(--amber)"]')).toHaveCount(1);
  await expect(canvas.locator('rect[stroke="var(--accent)"]')).toHaveCount(0);

  // Deselect: the frames play out, then leave.
  await page.mouse.click(box.x + 60, box.y + box.height - 60);
  expect(await frameAnimations(page)).toBeGreaterThan(0);
  await expect(frames).toHaveCount(0);
});
