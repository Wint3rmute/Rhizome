import { expect, test } from "./fixtures";

// The palette outside a project: the navbar's search button opens it.

const PALETTE = "command-palette";

test("desktop search opens the projects palette outside a project", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto("/settings");
  const button = page.getByRole("button", { name: "Open the go-to palette" });
  await button.click();
  const palette = page.getByTestId(PALETTE);
  await expect(palette).toContainText("Create new empty project");
  // The keyboard and navbar control the same dialog.
  await page.keyboard.press("Control+k");
  await expect(palette).toBeHidden();
  await page.setViewportSize({ width: 1023, height: 768 });
  await expect(button).toBeHidden();
  await page.keyboard.press("Control+k");
  await expect(palette).toBeVisible();
});
