import { answerAppDialog, createNewProject, projectIdFromUrl } from "./helpers";
import { expect, test } from "./fixtures";

// The visitor's guest account, made by their first change.
const GUEST = "guest-[0-9a-f]{8}";

function at(slug: string): RegExp {
  return new RegExp(`/projects/${GUEST}/${slug}/`);
}

test("clicking the padding of a project card opens the project", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New project" }).first().click();
  await answerAppDialog(page, "Drone System");
  await expect(page).toHaveURL(at("drone-system"));
  await page.goto("/projects");

  const card = page.getByRole("listitem").filter({ hasText: "Updated" });
  await expect(card).toBeVisible();
  // The card must leave its namespace link and project name clickable.
  for (const control of await card.locator("a, button").all()) {
    await control.click({ trial: true });
  }
  await card.click({ position: { x: 8, y: 8 } });
  await expect(page).toHaveURL(/\/drone-system\/overview$/);
});

test("renaming a project re-addresses it", async ({ page }) => {
  await createNewProject(page, "Old Name");
  await expect(page).toHaveURL(at("old-name"));

  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Rename project" }).click();
  await answerAppDialog(page, "Drone System");
  await expect(page).toHaveURL(at("drone-system"));

  // The project's files moved with it rather than being orphaned under
  // the old address.
  await page.goto(`/projects/${projectIdFromUrl(page)}/code`);
  await expect(page.getByText("main.hcl").first()).toBeVisible();
});
