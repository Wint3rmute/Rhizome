import { answerAppDialog, createNewProject, projectIdFromUrl } from "./helpers";
import { expect, type Page, test } from "./fixtures";

// Database mode (the default `rhizome web`) never deletes a project outright:
// it goes to the trash under the projects list, keeps its address there, and
// comes back whole when restored. Deleting it for good frees the address.
test("a deleted project waits in the trash until it is restored or deleted for good", async ({
  browser,
  page: first,
}) => {
  await first.goto("/");
  const origin = new URL(first.url()).origin;
  // The default context intercepts Sentry requests, which turns Chromium's
  // HTTP cache off; a real browser caches the 410 below. This page has no
  // routes, so it behaves like one.
  const context = await browser.newContext({
    baseURL: origin,
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  const trash = page.getByTestId("trash");
  const remove = async (from: Page) => {
    await from.getByRole("link", { name: "Settings", exact: true }).click();
    await from.getByRole("button", { name: "Delete project" }).click();
    await expect(from.getByTestId("app-dialog")).toContainText("trash");
    await answerAppDialog(from);
    await expect(from).toHaveURL(/\/projects$/);
  };
  // The address stays taken while the project is in the trash.
  const refused = async () => {
    await page.getByRole("button", { name: "New project" }).first().click();
    await answerAppDialog(page, "Drone");
    await expect(
      page.getByRole("alert").filter({ hasText: "in the trash" }),
    ).toBeVisible();
  };
  try {
    const id = await createNewProject(page, "Drone");
    await remove(page);
    await expect(trash).toContainText("Trash (1)");
    await refused();

    await page.goto("/projects");
    await trash.getByText("Trash (1)").click();
    await trash.getByRole("button", { name: "Restore" }).click();
    await expect(trash).toBeHidden();
    // Database mode names a project by its slug until projects get names.
    await page.getByRole("button", { name: /^drone/ }).click();
    await expect(page).toHaveURL(new RegExp(`/projects/${id}/`));
    await page.goto(`/projects/${id}/code`);
    await expect(page.getByText("main.hcl").first()).toBeVisible();

    await remove(page);
    await refused();
    await trash.getByText("Trash (1)").click();
    await trash.getByRole("button", { name: "Delete for good" }).click();
    await expect(page.getByTestId("app-dialog")).toContainText("for good");
    await answerAppDialog(page);
    await expect(trash).toBeHidden();

    // The earlier refusal is not remembered: the address is free at once,
    // without reloading the page.
    await page.getByRole("button", { name: "New project" }).first().click();
    await answerAppDialog(page, "Drone");
    await expect(page).toHaveURL(/\/projects\/guest-[0-9a-f]{8}\/drone\//);
    // A visitor's projects live in their guest account's namespace.
    expect(projectIdFromUrl(page)).toMatch(/^guest-[0-9a-f]{8}\/drone$/);
  } finally {
    await context.close();
  }
});
