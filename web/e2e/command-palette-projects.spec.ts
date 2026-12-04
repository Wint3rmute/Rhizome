import { expect, test } from "@playwright/test";
import { createNewProject } from "./helpers";

// The palette outside a project: the landing page and the projects list offer
// opening and creating projects; a project's palette offers the way back.

const PALETTE = "command-palette";

for (const path of ["/", "/projects"]) {
  test(`Ctrl-K on ${path} opens projects and creates them`, async ({
    page,
  }) => {
    const id = await createNewProject(page, "E2E root palette");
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
    await option("Open project E2E root palette").click();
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
      hasText: "Open project",
    }),
  ).toHaveCount(0);
  await page
    .getByTestId(PALETTE)
    .getByTestId("command-palette-option")
    .filter({ hasText: "Go to Projects" })
    .click();
  await expect(page).toHaveURL(/\/projects$/);
});
