import { expect, test } from "./fixtures";
import { createNewProject } from "./helpers";

// The palette outside a project: the landing page and the projects list offer
// opening and creating projects; a project's palette offers the way back.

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

for (const path of ["/", "/projects"]) {
  test(`Ctrl-K on ${path} opens projects and creates them`, async ({
    page,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem("rhizome-username", "Anne Lovelace");
    });
    const id = await createNewProject(page, "e2e-root-palette");
    await page.goto(path);
    // The chord is live once the page is hydrated; its body is the gate.
    await expect(
      page.getByRole("link", { name: "Rhizome" }).first(),
    ).toBeVisible();

    const palette = page.getByTestId(PALETTE);
    await expect(async () => {
      await page.keyboard.press("Control+k");
      await expect(palette).toBeVisible({ timeout: 500 });
    }).toPass();
    const option = (text: string | RegExp) =>
      palette.getByTestId("command-palette-option").filter({ hasText: text });
    await expect(option("Create new empty project")).toBeVisible();
    await expect(option("Create project from example")).toBeVisible();

    // Cycling the theme works without a project and changes the page theme.
    const theme = () =>
      page.evaluate(() => document.documentElement.dataset.theme);
    const before = await theme();
    await option("Cycle theme").click();
    await expect.poll(theme).not.toBe(before);
    await expect(async () => {
      await page.keyboard.press("Control+k");
      await expect(palette).toBeVisible({ timeout: 500 });
    }).toPass();

    // The example row opens the example picker.
    await option("Create project from example").click();
    await expect(
      page.getByRole("heading", { name: "Choose an Example Architecture" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await page.goto(path);

    // Opening a project from the palette navigates to it.
    await expect(async () => {
      await page.keyboard.press("Control+k");
      await expect(palette).toBeVisible({ timeout: 500 });
    }).toPass();
    await option("Open Project: Anne Lovelace / e2e-root-palette").click();
    await expect(page).toHaveURL(new RegExp(`/projects/${id}/overview`));
  });
}

test("a project's palette offers Go to Projects", async ({ page }) => {
  await createNewProject(page, "E2E go to projects");
  await expect(page.getByRole("link", { name: "Overview" })).toBeVisible();
  await expect(async () => {
    await page.keyboard.press("Control+k");
    await expect(page.getByTestId(PALETTE)).toBeVisible({ timeout: 500 });
  }).toPass();
  await expect(
    page.getByTestId(PALETTE).getByTestId("command-palette-option").filter({
      hasText: "Open Project:",
    }),
  ).toHaveCount(0);
  await page
    .getByTestId(PALETTE)
    .getByTestId("command-palette-option")
    .filter({ hasText: "Go to Projects" })
    .click();
  await expect(page).toHaveURL(/\/projects$/);
});
