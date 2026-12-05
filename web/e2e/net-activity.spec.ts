import { expect, test } from "@playwright/test";
import { createNewProject } from "./helpers";

test("idle shows Project Saved", async ({ page }) => {
  const id = await createNewProject(page, "E2E net idle");
  await page.goto(`/projects/${id}/overview`);
  await expect(page.getByTestId("diagnostics-status-bar")).toBeVisible();
  const pill = page.getByTestId("net-activity");
  await expect(pill).toContainText("Project Saved");
  await expect(pill).toHaveAttribute("data-state", "saved");
});
