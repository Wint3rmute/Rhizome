import { expect, test } from "./fixtures";
import { createFromExample, skipTourIfPresent } from "./helpers";

// The keyboard shortcuts help is generated from the shortcut registry; what
// only a real page proves is how it is reached: `?` from anywhere, the
// palette's "Keyboard shortcuts" row, and that `?` typed into a field stays
// a character.
test("? and the palette open the keyboard shortcuts help", async ({ page }) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E shortcuts help",
  );
  await page.goto(`/projects/${id}/modeling`);
  await skipTourIfPresent(page);
  await expect(page.getByTestId("diagram-toolbar")).toBeVisible();

  const help = page.getByTestId("shortcuts-help");
  await page.keyboard.press("?");
  await expect(help).toBeVisible();
  await expect(
    help.getByRole("heading", { name: "Modeling · Editing" }),
  ).toBeVisible();
  // Aliases are listed too: all shortcuts means all shortcuts.
  await expect(
    help.locator('[data-shortcut="modeling.delete"] kbd'),
  ).toHaveText(["Del", "Backspace"]);
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();

  // From the palette.
  const palette = page.getByTestId("command-palette");
  await expect(async () => {
    if (!(await palette.isVisible())) await page.keyboard.press("Control+k");
    await expect(palette.locator("input")).toBeVisible({ timeout: 1000 });
  }).toPass();
  await palette.locator("input").fill("keyboard shortcuts");
  await palette
    .getByTestId("command-palette-option")
    .filter({ hasText: "Keyboard shortcuts" })
    .first()
    .click();
  await expect(help).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();
});

test("? typed into a field stays a character", async ({ page }) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E shortcuts help typing",
  );
  await page.goto(`/projects/${id}/interfaces`);
  await skipTourIfPresent(page);
  const bar = page.getByRole("combobox", { name: "Scope and filters" });
  await bar.click();
  await page.keyboard.type("a?");
  await expect(bar).toHaveValue("a?");
  await expect(page.getByTestId("shortcuts-help")).toBeHidden();
});
