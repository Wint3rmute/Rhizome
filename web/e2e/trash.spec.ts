import { answerAppDialog, createNewProject, projectIdFromUrl } from "./helpers";
import { expect, test } from "./fixtures";

// Database mode (the default `rhizome web`) never deletes a project outright:
// it goes to the trash under the projects list, keeps its address there, and
// comes back whole when restored. Deleting it for good frees the address.
test("a deleted project waits in the trash until it is restored", async ({
  page,
}) => {
  const id = await createNewProject(page, "Drone");
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Delete project" }).click();
  await expect(page.getByTestId("app-dialog")).toContainText("trash");
  await answerAppDialog(page);

  await expect(page).toHaveURL(/\/projects$/);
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

test("deleting a project for good frees its address", async ({
  browser,
  page,
}) => {
  await page.goto("/");
  const origin = new URL(page.url()).origin;
  // The default context intercepts Sentry requests, which turns Chromium's
  // HTTP cache off; a real browser caches the 410 below. This page has no
  // routes, so it behaves like one.
  const context = await browser.newContext({
    baseURL: origin,
    reducedMotion: "reduce",
  });
  const cached = await context.newPage();
  try {
    await createNewProject(cached, "Drone");
    await cached.getByRole("link", { name: "Settings", exact: true }).click();
    await cached.getByRole("button", { name: "Delete project" }).click();
    await answerAppDialog(cached);
    await expect(cached).toHaveURL(/\/projects$/);

    // Trying the address while the project is in the trash is refused.
    await cached.getByRole("button", { name: "New project" }).first().click();
    await answerAppDialog(cached, "Drone");
    await expect(cached.getByRole("alert")).toContainText("in the trash");

    const trash = cached.getByTestId("trash");
    await trash.getByText("Trash (1)").click();
    await trash.getByRole("button", { name: "Delete for good" }).click();
    await expect(cached.getByTestId("app-dialog")).toContainText("for good");
    await answerAppDialog(cached);
    await expect(trash).toBeHidden();

    // The earlier refusal is not remembered: the address is free at once,
    // without reloading the page.
    await cached.getByRole("button", { name: "New project" }).first().click();
    await answerAppDialog(cached, "Drone");
    await expect(cached).toHaveURL(/\/projects\/guest-[0-9a-f]{8}\/drone\//);
    // A visitor's projects live in their guest account's namespace.
    expect(projectIdFromUrl(cached)).toMatch(/^guest-[0-9a-f]{8}\/drone$/);
  } finally {
    await context.close();
  }
});
