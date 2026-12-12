import { expect, test } from "./fixtures";
import { createFromExample, skipTourIfPresent } from "./helpers";

// Snap is a plain toggle on the toolbar's swap. `S` has one meaning, "new
// view from selection", so with nothing selected it leaves snapping alone.
// Holding Ctrl/Cmd does not disable snapping temporarily either.
test("the swap toggles snap; S and ctrl leave it alone", async ({ page }) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E snap toggle",
  );
  await page.goto(`/projects/${id}/modeling`);
  await skipTourIfPresent(page);

  const toolbar = page.getByTestId("diagram-toolbar");
  await expect(toolbar).toBeVisible();
  await expect(
    toolbar.getByRole("button", { name: "Snap", exact: true, pressed: true }),
  ).toBeVisible();

  // The old hold-to-disable override is gone: Ctrl changes nothing.
  await page.keyboard.down("Control");
  await expect(
    toolbar.getByRole("button", { name: "Snap", exact: true, pressed: true }),
  ).toBeVisible();
  await page.keyboard.up("Control");

  await page.keyboard.press("s");
  await expect(
    toolbar.getByRole("button", { name: "Snap", exact: true, pressed: true }),
  ).toBeVisible();

  await toolbar
    .getByRole("button", { name: "Snap", exact: true, pressed: true })
    .click();
  await expect(
    toolbar.getByRole("button", { name: "Snap", exact: true, pressed: false }),
  ).toBeVisible();
  await toolbar
    .getByRole("button", { name: "Snap", exact: true, pressed: false })
    .click();
  await expect(
    toolbar.getByRole("button", { name: "Snap", exact: true, pressed: true }),
  ).toBeVisible();
});
