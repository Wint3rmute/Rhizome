import { expect, test } from "./fixtures";

// Global settings live only in localStorage. Editing them is covered by the
// SettingsModal stories; what only a real page load proves is below.
const THEME_KEY = "THEME";

test("the Netrunner theme can be picked and survives a reload", async ({
  page,
}) => {
  // Netrunner is opt-in: "auto" never picks it, so a dark OS still gets dark.
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  const html = page.locator("html");
  await expect(html).toHaveAttribute("data-theme", "dark");

  await page.getByRole("button", { name: "Open settings" }).click();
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
  await page.getByRole("button", { name: "Open settings" }).click();
  await expect(page.locator("select#settings-theme")).toHaveValue("netrunner");
});
