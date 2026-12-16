import { expect, type Page, test } from "./fixtures";
import { createNewProject } from "./helpers";

// Selecting a component draws two nested frames and the blue connect
// handles around it, which scale and fade in; deselecting reverses them. The part itself keeps its configured
// colour while selected: selection never recolours the outline.

async function addComponent(page: Page, label: string): Promise<void> {
  await page.getByRole("button", { name: "+ Component" }).click();
  const modal = page.getByTestId("create-component-modal");
  await modal.locator("#new-comp-name").fill(label);
  await modal.getByRole("button", { name: "Create definition" }).click();
  await expect(modal).toBeHidden();
}

// Svelte runs transitions through Element.animate. Recording each call on a
// selection mark shows it animated without racing the 160 ms animation
// itself (a slow runner can finish it before a sample).
const MARKS = ["diagram-selection-frame", "diagram-connect-handles"];
async function recordFrameAnimations(page: Page): Promise<void> {
  await page.addInitScript((marks: string[]) => {
    const calls: string[] = [];
    (window as unknown as { frameAnimations: string[] }).frameAnimations =
      calls;
    // eslint-disable-next-line @typescript-eslint/unbound-method -- re-bound below with call()
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (keyframes, options) {
      const testid = this.getAttribute("data-testid");
      if (testid !== null && marks.includes(testid)) calls.push(testid);
      return animate.call(this, keyframes, options);
    };
  }, MARKS);
}

/** Which selection marks have started animating, then forgets them. */
async function takeFrameAnimations(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const calls = (window as unknown as { frameAnimations: string[] })
      .frameAnimations;
    return [...new Set(calls.splice(0))].sort();
  });
}

// The e2e config runs with reduced motion (diagram tweens cut, so undo
// assertions read settled nodes). These tests set motion explicitly.
test.describe("with motion", () => {
  test.use({ reducedMotion: "no-preference" });

  test("selection frames animate in and out, and the outline keeps its colour", async ({
    page,
  }) => {
    await recordFrameAnimations(page);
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
    await takeFrameAnimations(page);

    // Select: both frames appear, animating, around an amber outline.
    // The label ignores the pointer, so click the node through its centre.
    const node = await canvas.getByText("framed").first().boundingBox();
    if (!node) throw new Error("no node box");
    await page.mouse.click(node.x + node.width / 2, node.y + node.height / 2);
    await expect(frames).toHaveCount(2);
    await expect
      .poll(() => takeFrameAnimations(page))
      .toEqual(MARKS.toSorted());
    await expect(canvas.locator('rect[stroke="var(--amber)"]')).toHaveCount(1);
    await expect(canvas.locator('rect[stroke="var(--accent)"]')).toHaveCount(0);

    // Deselect: the frames play out, then leave.
    await page.mouse.click(box.x + 60, box.y + box.height - 60);
    await expect(frames).toHaveCount(0);
    expect(await takeFrameAnimations(page)).toEqual(MARKS.toSorted());
  });
});

test("under reduced motion the selection marks appear without animating", async ({
  page,
}) => {
  await recordFrameAnimations(page);
  const id = await createNewProject(page, "E2E selection still");
  await page.goto(`/projects/${id}/modeling`);
  await expect(page.getByTestId("diagram-toolbar")).toBeVisible();
  await addComponent(page, "still");

  const canvas = page.getByTestId("diagram-canvas");
  const frames = canvas.getByTestId("diagram-selection-frame");
  // Creation selects the node asynchronously after the modal closes.
  await expect(frames).toHaveCount(2);
  const box = await canvas.boundingBox();
  if (!box) throw new Error("no canvas box");
  await page.mouse.click(box.x + 60, box.y + box.height - 60);
  await expect(frames).toHaveCount(0);

  const node = await canvas.getByText("still").first().boundingBox();
  if (!node) throw new Error("no node box");
  await page.mouse.click(node.x + node.width / 2, node.y + node.height / 2);
  await expect(frames).toHaveCount(2);
  await page.mouse.click(box.x + 60, box.y + box.height - 60);
  await expect(frames).toHaveCount(0);
  expect(await takeFrameAnimations(page)).toEqual([]);
});
