import { expect, test } from "@playwright/test";

// Global settings live only in localStorage (see TransitionState,
// ThemeState, WarningLevelState).
const THEME_KEY = "THEME";
const WARNING_KEY = "RHIZOME_WARNING_LEVEL";
const TRANSITION_KEY = "RHIZOME_TRANSITION_MS";
const UNDO_TRANSITION_KEY = "RHIZOME_UNDO_TRANSITION_MS";

test("settings modal edits global settings and persists them", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Open settings" }).click();
  const dialog = page.getByTestId("settings-modal");
  await expect(dialog).toBeVisible();

  const theme = page.locator("select#settings-theme");
  await expect(theme).toBeVisible();
  await theme.selectOption("dark");
  await expect
    .poll(
      async () =>
        await page.evaluate((k) => localStorage.getItem(k), THEME_KEY),
    )
    .toBe("dark");

  const level = page.locator("select#settings-warning-level");
  await level.selectOption("business");
  await expect
    .poll(
      async () =>
        await page.evaluate((k) => localStorage.getItem(k), WARNING_KEY),
    )
    .toBe('"business"');

  const transition = page.locator("input#settings-transition");
  await transition.fill("1200");
  await expect(page.getByTestId("settings-transition-value")).toContainText(
    "1200",
  );
  await expect
    .poll(
      async () =>
        await page.evaluate((k) => localStorage.getItem(k), TRANSITION_KEY),
    )
    .toBe("1200");

  // Undo/redo has its own duration, separate from view switches.
  const undoTransition = page.locator("input#settings-undo-transition");
  await expect(undoTransition).toHaveValue("250");
  await undoTransition.fill("400");
  await expect(
    page.getByTestId("settings-undo-transition-value"),
  ).toContainText("400");
  await expect
    .poll(
      async () =>
        await page.evaluate(
          (k) => localStorage.getItem(k),
          UNDO_TRANSITION_KEY,
        ),
    )
    .toBe("400");
  await expect(transition).toHaveValue("1200");

  await page.getByRole("button", { name: "Close settings" }).click();
  await expect(dialog).toBeHidden();

  await page.reload();
  await page.getByRole("button", { name: "Open settings" }).click();
  await expect(page.locator("select#settings-theme")).toHaveValue("dark");
  await expect(page.locator("select#settings-warning-level")).toHaveValue(
    "business",
  );
  await expect(page.locator("input#settings-transition")).toHaveValue("1200");
  await expect(page.locator("input#settings-undo-transition")).toHaveValue(
    "400",
  );
});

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
  // The theme's own tokens apply: acid-lime accent, black browser chrome.
  expect(
    await page.evaluate(() =>
      getComputedStyle(document.documentElement)
        .getPropertyValue("--accent")
        .trim(),
    ),
  ).toBe("#c6ff00");
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute(
    "content",
    "#0A0A0A",
  );

  // The pre-paint script restores it before the app boots.
  await page.reload();
  await expect(html).toHaveAttribute("data-theme", "netrunner");
  await page.getByRole("button", { name: "Open settings" }).click();
  await expect(page.locator("select#settings-theme")).toHaveValue("netrunner");
});

test("reset to default restores the diagram transition time", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Open settings" }).click();
  const reset = page.getByTestId("settings-transition-reset");
  // At the default, there is nothing to reset.
  await expect(reset).toBeDisabled();

  await page.locator("input#settings-transition").fill("1200");
  await expect(reset).toBeEnabled();
  await reset.click();

  await expect(page.locator("input#settings-transition")).toHaveValue("500");
  await expect(page.getByTestId("settings-transition-value")).toContainText(
    "500 ms",
  );
  await expect(reset).toBeDisabled();
  await expect
    .poll(
      async () =>
        await page.evaluate((k) => localStorage.getItem(k), TRANSITION_KEY),
    )
    .toBe("500");
});

test("a corrupt stored transition falls back to the default", async ({
  page,
}) => {
  await page.addInitScript(
    (key) => void localStorage.setItem(key, "fast"),
    TRANSITION_KEY,
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Open settings" }).click();
  await expect(page.locator("input#settings-transition")).toHaveValue("500");
});

test("guided tour starts from settings", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Open settings" }).click();
  await page.getByRole("button", { name: "Start the guided tour" }).click();
  await expect(page.getByTestId("settings-modal")).toBeHidden();
  const dialog = page.locator(".tour-root").getByRole("dialog");
  await expect(dialog).toBeVisible({ timeout: 20000 });
  await expect(dialog.getByText("Welcome to Rhizome 👋")).toBeVisible();
});

test("escape dismisses the settings modal", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Open settings" }).click();
  const dialog = page.getByTestId("settings-modal");
  await expect(dialog).toBeVisible();
  // Focus stays on the opener button, so this proves the window-level
  // handler rather than a backdrop-only keydown.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});
