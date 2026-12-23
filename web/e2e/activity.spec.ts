import {
  createFromExample,
  createNewProject,
  replaceModel,
  storedFiles,
} from "./helpers";
import { expect, type Page, test } from "./fixtures";

// The audit trail in database mode (proposal 0007, task 0007.5): every
// change is recorded with who made it. A project's Overview shows its
// activity, saves grouped into editing sessions with the undo labels of what
// they did, and admins read the whole instance's trail.

type Rhizome = (...args: string[]) => Promise<string>;

/** Makes the admin account `handle` with the CLI and signs `page` in as it. */
async function signInAsAdmin(
  page: Page,
  rhizome: Rhizome,
  handle: string,
  name: string,
): Promise<void> {
  await rhizome("users", "add", handle, "--name", name, "--admin");
  const link = (await rhizome("users", "sign-in-link", handle)).trim();
  await page.goto(link);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/projects$/);
  await expect(
    page.getByRole("alert").filter({ hasText: `Signed in as ${name}` }),
  ).toBeVisible();
}

const MODEL = `system "home" {
}
`;

test("creating a project from an example is one save", async ({ page }) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E example creation",
  );
  const response = await page.request.get(`/api/projects/${id}/revisions`);
  expect(response.ok()).toBe(true);
  const body = (await response.json()) as { revisions: unknown[] };
  expect(body.revisions).toHaveLength(1);

  await page.goto(`/projects/${id}/overview`);
  const feed = page.getByTestId("activity-feed");
  await expect(feed).toContainText("created the project");
  await expect(feed).not.toContainText("saves");

  const gallery = await page.getByTestId("overview-gallery").boundingBox();
  const activity = await feed.boundingBox();
  const completion = await page.locator("#completion-title").boundingBox();
  if (!gallery || !activity || !completion)
    throw new Error("Missing overview panels");
  expect(activity.y).toBeGreaterThanOrEqual(gallery.y + gallery.height);
  expect(completion.y).toBeGreaterThan(activity.y);
});

test("Overview shows who changed a project, and admins read the audit trail", async ({
  page,
  rhizome,
}) => {
  await signInAsAdmin(page, rhizome, "ada", "Ada Lovelace");
  const id = await createNewProject(page, "Drone");
  expect(id).toBe("ada/drone");
  await replaceModel(page, MODEL);

  // An undoable rename: its undo label goes along with the save.
  await page.goto(`/projects/${id}/inventory/home`);
  const name = page.getByLabel("System name");
  await expect(name).toBeEnabled();
  await name.fill("house");
  await name.press("Enter");
  await expect(page.getByTestId("rename-confirm")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect
    .poll(async () => (await storedFiles(page))["main.hcl"] ?? "")
    .toContain('system "house"');

  await page.goto(`/projects/${id}/overview`);
  const feed = page.getByTestId("activity-feed");
  await expect(feed).toContainText("Ada Lovelace created the project");
  // The details of a session show once it is opened.
  await expect(feed.getByTestId("activity-changes").first()).toBeHidden();
  await feed
    .getByTestId("activity-entry")
    .filter({ hasText: "rename home" })
    .locator("summary")
    .click();
  await expect(feed).toContainText("rename home");
  // What changed in model terms comes from the server, not the undo label:
  // it pairs the renamed system with its old name.
  await expect(feed.getByTestId("activity-changes").first()).toContainText(
    "renamed system home to house",
  );

  // The trail names the sign-in, and the command line that made the account.
  await page.goto("/admin/events");
  const trail = page.getByTestId("audit-trail");
  await expect(trail).toContainText("created the account @ada (admin)");
  await expect(trail).toContainText("signed in with a sign-in link");
  await expect(trail).toContainText("saved the project");
  await page.getByTestId("audit-trail-kind").selectOption("auth.");
  await expect(trail.getByTestId("audit-event").first()).toHaveAttribute(
    "data-kind",
    /^auth\./,
  );
  await expect(trail).not.toContainText("saved the project");
});
