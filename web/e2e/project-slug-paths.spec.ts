import {
  answerAppDialog,
  createNewProject,
  onAppDialog,
  projectIdFromUrl,
} from "./helpers";
import { expect, type Page, test } from "./fixtures";

// The visitor's guest account, made by their first change.
const GUEST = "guest-[0-9a-f]{8}";

function at(slug: string): RegExp {
  return new RegExp(`/projects/${GUEST}/${slug}/`);
}

// A project lives at the slug of its name, in its creator's namespace: a
// visitor's "Drone System" is created at /projects/guest-…/drone-system (their
// guest account's handle) and nowhere else. Because the slug *is* the
// project's identity, a second name that slugs to the same address is
// refused — by the store (so no UI can create it) and surfaced in the UI.
test("a new project is addressed by the slug of its name", async ({ page }) => {
  await page.goto("/");
  const create = page.getByRole("button", { name: "New project" }).first();
  await expect(create).toBeVisible();
  await onAppDialog(page, "Drone System");
  await create.click();

  // The address is the slug: no id, no uuid.
  await expect(page).toHaveURL(
    new RegExp(`/projects/${GUEST}/drone-system/(code|overview)`),
  );
  await expect(page.getByText("Drone System")).toBeVisible();
});

test("a guest opens project settings after entering the project", async ({
  page,
}) => {
  await createNewProject(page, "Drone System");
  await page.getByRole("link", { name: "Rhizome", exact: true }).click();

  await page.getByRole("link", { name: "All projects", exact: true }).click();
  const card = page.getByRole("listitem").filter({ hasText: "Drone System" });
  await expect(card.getByRole("link", { name: "Edit" })).toHaveCount(0);
  await expect(
    card.getByRole("button", { name: /^(Rename|Delete)$/ }),
  ).toHaveCount(0);
  await card.getByRole("button", { name: /Drone System/i }).click();
  await page
    .getByRole("link", { name: "Project settings", exact: true })
    .click();
  await expect(page).toHaveURL(
    new RegExp(`/projects/${GUEST}/drone-system/settings$`),
  );

  // The navbar opens the same settings as the Overview link.
  const destination = page.url();
  await page.getByRole("link", { name: "Overview", exact: true }).click();
  const settings = page.getByRole("link", { name: "Settings", exact: true });
  await settings.click();
  await expect(page).toHaveURL(destination);
  await expect(settings).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("radio", { name: /Private/ })).toBeEnabled();
});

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

test("creating a second project with the same slug is refused", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New project" }).first().click();
  await answerAppDialog(page, "Drone System");
  await expect(page).toHaveURL(at("drone-system"));
  await skipTour(page);

  // Same slug, different name — refused, with the contested address spelled
  // out so the user knows which name to change.
  await page.goto("/");
  await page.getByRole("button", { name: "New project" }).first().click();
  await answerAppDialog(page, "drone system!");
  await expect(page.getByRole("alert")).toContainText("drone-system");

  // …and nothing was created: still on the landing page, and the projects
  // list holds just the one project.
  await expect(page).toHaveURL(/\/$/);
  await page.goto("/projects");
  await expect(
    page.getByRole("listitem").filter({ hasText: "Updated" }),
  ).toHaveCount(1);
  // The card still offers the original project (the toast quotes the refused
  // name too, so target the card's own button).
  await expect(
    page.getByRole("button", { name: /drone[ -]system/i }),
  ).toBeVisible();
});

test("renaming a project re-addresses it", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New project" }).first().click();
  await answerAppDialog(page, "Old Name");
  await expect(page).toHaveURL(at("old-name"));
  await skipTour(page);

  await page.getByRole("link", { name: "Overview", exact: true }).click();
  await page.getByRole("button", { name: "Rename project" }).click();
  await answerAppDialog(page, "Drone System");
  await expect(page).toHaveURL(at("drone-system"));

  // The project's files moved with it rather than being orphaned under
  // the old address.
  await page.goto(`/projects/${projectIdFromUrl(page)}/code`);
  await expect(page.getByText("main.hcl").first()).toBeVisible();
});

async function skipTour(page: Page) {
  const tour = page.locator(".tour-root").getByRole("dialog");
  if (await tour.isVisible()) {
    await tour.getByRole("button", { name: "Skip" }).click();
    await expect(tour).toBeHidden();
  }
}
