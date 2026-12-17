import { expect, test } from "./fixtures";

// Global settings live only in localStorage. Editing them is covered by the
// ApplicationSettingsPage stories; what only a real page load proves is below.
const THEME_KEY = "THEME";

test("the Netrunner theme can be picked and survives a reload", async ({
  page,
}) => {
  // Netrunner is opt-in: "auto" never picks it, so a dark OS still gets dark.
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  const html = page.locator("html");
  await expect(html).toHaveAttribute("data-theme", "dark");

  await expect(page.getByRole("button", { name: "Open settings" })).toHaveCount(
    0,
  );
  await page
    .getByTestId("account-menu")
    .getByRole("button", { name: /^Account/ })
    .click();
  await page
    .getByTestId("account-menu")
    .getByRole("link", { name: "Application settings" })
    .click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(
    page.getByRole("heading", { name: "Application settings" }),
  ).toBeVisible();
  await page.locator("select#settings-theme").selectOption("netrunner");
  await expect(html).toHaveAttribute("data-theme", "netrunner");
  await expect
    .poll(
      async () =>
        await page.evaluate((k) => localStorage.getItem(k), THEME_KEY),
    )
    .toBe("netrunner");
  // The pre-paint script restores it before the app boots.
  await page.reload();
  await expect(html).toHaveAttribute("data-theme", "netrunner");
  await expect(page.locator("select#settings-theme")).toHaveValue("netrunner");
});

test("thread icon size survives a reload and resets to the default", async ({
  page,
}) => {
  await page.goto("/settings");
  const slider = page.getByRole("slider", { name: /Thread icon size/ });
  await expect(slider).toHaveValue("36");
  await slider.press("End");
  await expect(slider).toHaveValue("72");
  await page.reload();
  await expect(slider).toHaveValue("72");
  await page.getByTestId("settings-thread-icon-size-reset").click();
  await expect(slider).toHaveValue("36");
});
