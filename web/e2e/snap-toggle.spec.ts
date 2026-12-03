import { expect, test } from "@playwright/test";
import { createFromExample, skipTourIfPresent } from "./helpers";

// Snap is a plain toggle now: `S` flips it with nothing selected (with a
// selection `S` still means "new view from selection", mirroring how `C`
// and `F` double as cycling keys). Holding Ctrl/Cmd no longer disables
// snapping temporarily.
test("s toggles snap, ctrl no longer overrides it", async ({ page }) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E snap toggle",
  );
  await page.goto(`/projects/${id}/modeling`);
  await skipTourIfPresent(page);

  const toolbar = page.getByTestId("diagram-toolbar");
  await expect(toolbar).toBeVisible();
  await expect(toolbar.getByRole("button", { name: "Snap ON" })).toBeVisible();

  // The old hold-to-disable override is gone: Ctrl changes nothing.
  await page.keyboard.down("Control");
  await expect(toolbar.getByRole("button", { name: "Snap ON" })).toBeVisible();
  await page.keyboard.up("Control");

  await page.keyboard.press("s");
  await expect(toolbar.getByRole("button", { name: "Snap OFF" })).toBeVisible();
  await page.keyboard.press("s");
  await expect(toolbar.getByRole("button", { name: "Snap ON" })).toBeVisible();
});
