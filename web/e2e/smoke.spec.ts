import { onAppDialog } from "./helpers";
import { expect, test } from "./fixtures";

// Smoke: the landing page loads and the new-project flow reaches a workspace page.
// Project persistence (OPFS/IDB) starts from a fresh browser context, so the
// landing page always offers "New project".
test("landing creates a new project", async ({ page }) => {
  await page.goto("/");
  const create = page.getByRole("button", { name: "New project" }).first();
  await expect(create).toBeVisible();
  await onAppDialog(page, "E2E smoke");
  await create.click();
  // First-run creation opens the guided tour, which routes onward to
  // the overview — either landing proves the creation flow.
  await expect(page).toHaveURL(/\/projects\/.+\/(code|overview)/);
});
