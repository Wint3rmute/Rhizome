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
// snapping: right after the click the viewBox is still between the start and
// the fitted frame, and it settles on a different frame later.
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
  await page.goto(`/projects/${id}/modeling`);
  const canvas = page.getByTestId("diagram-canvas");
  await expect(canvas).toBeVisible();
  await page.waitForTimeout(1500);

  const box = await canvas.boundingBox();
  if (!box) throw new Error("canvas has no box");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 600);
  await page.waitForTimeout(300);
  const zoomed = await canvas.getAttribute("viewBox");

  // Sample every frame inside the page so a slow test runner can't miss it.
  const samples = page.evaluate(
    (testId) =>
      new Promise<string[]>((resolve) => {
        const el = document.querySelector(`[data-testid="${testId}"]`);
        const seen: string[] = [];
        const t0 = performance.now();
        const frame = () => {
          seen.push(el?.getAttribute("viewBox") ?? "");
          if (performance.now() - t0 < 1500) requestAnimationFrame(frame);
          else resolve(seen);
        };
        frame();
      }),
    "diagram-canvas",
  );
  await page.keyboard.press("f");
  const seen = [...new Set(await samples)];
  expect(seen[0]).toBe(zoomed);
  // start frame, at least one in-between frame, and the fitted frame
  expect(seen.length).toBeGreaterThan(2);
});
