import { answerAppDialog, createNewProject } from "./helpers";
import { expect, test } from "./fixtures";

// Database mode (the default `rhizome web`) never deletes a project outright:
// it goes to the trash under the projects list, keeps its address there, and
// comes back whole when restored. Deleting it for good frees the address.
test("a deleted project waits in the trash until it is restored", async ({
  page,
}) => {
  const id = await createNewProject(page, "Drone");
  await page.goto("/projects");
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByTestId("app-dialog")).toContainText("trash");
  await answerAppDialog(page);

  await expect(page.getByRole("button", { name: "Rename" })).toHaveCount(0);
  const trash = page.getByTestId("trash");
  await expect(trash).toContainText("Trash (1)");

  // The address stays taken while the project is in the trash.
  await page.getByRole("button", { name: "New project" }).first().click();
  await answerAppDialog(page, "Drone");
  await expect(page.getByRole("alert")).toContainText("in the trash");

  await page.goto("/projects");
  await trash.getByText("Trash (1)").click();
  await trash.getByRole("button", { name: "Restore" }).click();
  await expect(trash).toBeHidden();
  // Database mode names a project by its slug until projects get names.
  await page.getByRole("button", { name: /^drone/ }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${id}/`));
  await page.goto(`/projects/${id}/code`);
  await expect(page.getByText("main.hcl").first()).toBeVisible();
});

test("deleting a project for good frees its address", async ({ page }) => {
  await createNewProject(page, "Drone");
  await page.goto("/projects");
  await page.getByRole("button", { name: "Delete" }).click();
  await answerAppDialog(page);

  const trash = page.getByTestId("trash");
  await trash.getByText("Trash (1)").click();
  await trash.getByRole("button", { name: "Delete for good" }).click();
  await expect(page.getByTestId("app-dialog")).toContainText("for good");
  await answerAppDialog(page);
  await expect(trash).toBeHidden();

  // A visitor's projects live in their guest account's namespace.
  const id = await createNewProject(page, "Drone");
  expect(id).toMatch(/^guest-[0-9a-f]{8}\/drone$/);
});
