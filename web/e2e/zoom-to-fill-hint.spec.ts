import { expect, test } from "./fixtures";
import { createFromExample } from "./helpers";

// Zoom-to-fill announces itself in the activity hint (the canvas's
// bottom-corner "what's happening" label), whether triggered by clicking
// the toolbar button or by pressing F — the same flashActivity path every
// other one-shot action (Undo, hidden rows) uses.
test("zoom to fill flashes a hint via toolbar click and via F", async ({
  page,
}) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E zoom to fill hint",
  );
  await page.goto(`/projects/${id}/modeling`);

  const toolbar = page.getByTestId("diagram-toolbar");
  await expect(toolbar).toBeVisible();
  await expect(page.getByTestId("diagram-canvas")).toBeVisible();
  const hint = page.getByTestId("activity-hint");

  await toolbar.getByRole("button", { name: "Zoom to fill" }).click();
  await expect(hint).toHaveText("Zoomed to fill");

  await page.keyboard.press("f");
  await expect(hint).toHaveText("Zoomed to fill");
});

// Zoom to fill glides the camera with the view-transition system instead of
// snapping: halfway through the transition the viewBox is between the start
// and the fitted frame, and the annotations, which stay where they are, are
// as solid as before.
test("zoom to fill animates the camera instead of snapping", async ({
  page,
}) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E zoom to fill animation",
  );
  // The suite runs with reduced motion, which makes every transition cut.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  // A fake clock, so the test decides when animation frames run. Sampling
  // them as they happen raced the key press on a busy machine.
  await page.clock.install();
  await page.goto(`/projects/${id}/modeling/quadcopter.hcl`);
  const canvas = page.getByTestId("diagram-canvas");
  await expect(canvas).toBeVisible();
  await page.waitForTimeout(1500);

  const viewBox = async () => (await canvas.getAttribute("viewBox")) ?? "";
  const annotation = canvas.getByText("GPS feed is noisy");
  await expect(annotation).toHaveCount(1);
  const opened = await viewBox();
  const box = await canvas.boundingBox();
  if (!box) throw new Error("canvas has no box");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 600);
  await expect(canvas).not.toHaveAttribute("viewBox", opened);
  const zoomed = await viewBox();

  // Time stands still from here until runFor. The target only has to be
  // later than the page's clock.
  await page.clock.pauseAt(Date.now() + 60_000);
  await page.keyboard.press("f");
  await expect(page.getByTestId("activity-hint")).toHaveText("Zoomed to fill");
  // No frame has run yet, so the camera has not moved.
  await expect(canvas).toHaveAttribute("viewBox", zoomed);

  // Half of the default 800ms transition, then well past its end.
  await page.clock.runFor(400);
  const midway = await viewBox();
  await expect(annotation).toHaveCount(1);
  expect(
    await annotation.evaluate((text) => {
      let opacity = 1;
      for (let el: Element | null = text; el; el = el.parentElement) {
        opacity *= Number(getComputedStyle(el).opacity);
      }
      return opacity;
    }),
  ).toBe(1);
  await page.clock.runFor(800);
  const fitted = await viewBox();

  expect(fitted).not.toBe(zoomed);
  expect(midway).not.toBe(zoomed);
  expect(midway).not.toBe(fitted);
});
