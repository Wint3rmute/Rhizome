import type { Browser } from "@playwright/test";
import {
  answerAppDialog,
  createNewProject,
  skipTourIfPresent,
} from "./helpers";
import { expect, type Page, test } from "./fixtures";

// Sharing in database mode (proposal 0007): private projects open only to
// their members and instance admins, Viewers read without taking the lock,
// groups own projects, and an old address keeps leading to a project after a
// rename or a move.

type Rhizome = (...args: string[]) => Promise<string>;

/** Makes the account `handle` with the CLI and signs `page` in as it. */
async function signIn(
  page: Page,
  rhizome: Rhizome,
  handle: string,
  name: string,
  admin = false,
): Promise<void> {
  await rhizome(
    "users",
    "add",
    handle,
    "--name",
    name,
    ...(admin ? ["--admin"] : []),
  );
  const link = (await rhizome("users", "sign-in-link", handle)).trim();
  await page.goto(link);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/projects$/);
  await expect(
    page.getByRole("alert").filter({ hasText: `Signed in as ${name}` }),
  ).toBeVisible();
}

/** A second person, in their own browser context. */
async function otherPerson(browser: Browser, baseURL: string): Promise<Page> {
  const context = await browser.newContext({ baseURL });
  return context.newPage();
}

/**
 * Frees the lock `page` holds with the badge's Unlock button. A tab that
 * merely leaves keeps it until its lease lapses (15 s).
 */
async function letGo(page: Page): Promise<void> {
  const badge = page.getByTestId("lock-badge").first();
  await badge.getByRole("button", { name: /^Locked by / }).click();
  await badge.getByRole("button", { name: "Unlock" }).click();
  await expect(badge.getByRole("button", { name: "Not locked" })).toBeVisible();
}

test("a private project opens only to its members and admins, and follows a rename", async ({
  page,
  browser,
  baseURL,
  rhizome,
}) => {
  await signIn(page, rhizome, "ada", "Ada Lovelace");
  expect(await createNewProject(page, "Drone")).toBe("ada/drone");
  // Her tab would keep the lock while open: she lets go for Grace.
  await letGo(page);

  // Ada makes it private from its sharing settings.
  await page.goto("/projects/ada/drone/settings");
  const private_ = page.getByRole("radio", { name: /Private/ });
  await private_.check();
  await expect(private_).toBeChecked();

  // Grace cannot see it.
  const grace = await otherPerson(browser, baseURL ?? "");
  await signIn(grace, rhizome, "grace", "Grace Hopper");
  await grace.goto("/projects/ada/drone/overview");
  await expect(grace.getByText("Project not found")).toBeVisible();

  // Ada makes her a Viewer: she reads it, but never takes the lock.
  const form = page.getByTestId("add-member-form");
  await form.getByLabel("User or group").fill("grace");
  await form.getByRole("button", { name: "Add" }).click();
  await expect(page.getByLabel("Role of grace")).toHaveValue("viewer");

  await grace.goto("/projects/ada/drone/overview");
  await expect(
    grace.getByTestId("lock-badge").getByRole("button", { name: "View only" }),
  ).toBeVisible();

  await grace.goto("/projects/ada/drone/settings");
  await expect(
    grace.getByRole("button", { name: /^(Rename|Delete) project$/ }),
  ).toHaveCount(0);
  // Ada renames it: the old address leads to the new one.
  await page.goto("/projects/ada/drone/settings");
  await page.getByRole("button", { name: "Rename project" }).click();
  await answerAppDialog(page, "Quad");
  await expect(page).toHaveURL(/\/projects\/ada\/quad\/overview$/);

  await grace.goto("/projects/ada/drone/overview");
  await expect(grace).toHaveURL(/\/projects\/ada\/quad\/overview$/);
});

test("open tabs follow a rename, and forget a project taken from them", async ({
  page,
  browser,
  baseURL,
  rhizome,
}) => {
  await signIn(page, rhizome, "ada", "Ada Lovelace");
  await createNewProject(page, "Drone");
  await letGo(page);
  await page.goto("/projects/ada/drone/settings");
  const grace = await otherPerson(browser, baseURL ?? "");
  await signIn(grace, rhizome, "grace", "Grace Hopper");
  await grace.goto("/projects/ada/drone/overview");
  await expect(grace).toHaveURL(/\/projects\/ada\/drone\/overview$/);
  await expect(
    grace.getByRole("button", { name: /^Connection: Live/ }),
  ).toBeVisible();

  // The same project, only spelled differently: its next news still counts.
  const rename = async (name: string) => {
    await page.goto("/projects/ada/drone/settings");
    await page.getByRole("button", { name: "Rename project" }).click();
    await answerAppDialog(page, name);
  };
  await rename("DRONE");
  await expect(page.getByText("DRONE").first()).toBeVisible();
  await rename("Quad");
  // Grace's tab goes along and shows the project there, without a reload.
  await expect(grace).toHaveURL(/\/projects\/ada\/quad\/overview$/);
  await expect(grace.getByText("Project not found")).toBeHidden();
  await expect(grace.getByTestId("lock-badge").first()).toBeVisible();

  // Ada makes it private while Grace looks at it.
  await page.goto("/projects/ada/quad/settings");
  await page.getByRole("radio", { name: /Private/ }).check();
  await expect(grace).toHaveURL(/\/projects$/);
  await expect(grace.getByText("Quad", { exact: true })).toHaveCount(0);
  // Not even from what the tab had read.
  await grace.goBack();
  await expect(grace.getByText("Project not found")).toBeVisible();
});

test("a new project shows the personal namespace even without groups", async ({
  page,
  rhizome,
}) => {
  await signIn(page, rhizome, "ada", "Ada Lovelace");
  await page.getByRole("button", { name: "New project" }).first().click();
  const dialog = page.getByTestId("app-dialog");
  const picker = dialog.getByRole("combobox", { name: "Namespace" });
  await expect(picker).toBeVisible();
  await expect(picker.locator("option")).toHaveText(["@ada (your namespace)"]);
  await expect(picker).toHaveValue("ada");
  await expect(dialog.getByRole("radio", { name: /Internal/ })).toBeChecked();
  await answerAppDialog(page, "Probe");
  await expect(page).toHaveURL(/\/projects\/ada\/probe\/overview$/);
  await page.goto("/projects/ada/probe/settings");
  await expect(page.getByRole("radio", { name: /Internal/ })).toBeChecked();
});

test("a new project starts with the visibility picked for it", async ({
  page,
  browser,
  baseURL,
  rhizome,
}) => {
  await signIn(page, rhizome, "ada", "Ada Lovelace");
  await page.getByRole("button", { name: "New project" }).first().click();
  const dialog = page.getByTestId("app-dialog");
  await dialog.getByRole("radio", { name: /Private/ }).check();
  await answerAppDialog(page, "Secret");
  await expect(page).toHaveURL(/\/projects\/ada\/secret\/overview$/);
  await page.goto("/projects/ada/secret/settings");
  await expect(page.getByRole("radio", { name: /Private/ })).toBeChecked();

  const grace = await otherPerson(browser, baseURL ?? "");
  await signIn(grace, rhizome, "grace", "Grace Hopper");
  await grace.goto("/projects/ada/secret/overview");
  await expect(grace.getByText("Project not found")).toBeVisible();
});

test("a new project can start in a group its owner belongs to", async ({
  page,
  rhizome,
}) => {
  await signIn(page, rhizome, "ada", "Ada Lovelace", true);
  await page.goto("/groups");
  const newGroup = page.getByTestId("new-group-form");
  await newGroup.getByLabel("Username").fill("drone-team");
  await newGroup.getByLabel("Display name").fill("Drone team");
  await newGroup.getByRole("button", { name: "Create group" }).click();
  await expect(page).toHaveURL(/\/groups\/drone-team$/);

  await page.goto("/");
  await page.getByRole("button", { name: "New project" }).first().click();
  const dialog = page.getByTestId("app-dialog");
  await expect(dialog.getByTestId("app-dialog-input")).toHaveValue(
    "Untitled project",
  );
  const picker = dialog.getByTestId("app-dialog-choice");
  await expect(picker.locator("option")).toHaveText([
    "@ada (your namespace)",
    "@drone-team (Drone team)",
  ]);
  await picker.selectOption("drone-team");
  await dialog.getByTestId("app-dialog-input").fill("Probe");
  await dialog.getByTestId("app-dialog-confirm").click();
  await expect(page).toHaveURL(/\/projects\/drone-team\/probe\/overview$/);
  await skipTourIfPresent(page);
});

test("an admin's group owns the projects moved to it, and its members edit them", async ({
  page,
  browser,
  baseURL,
  rhizome,
}) => {
  // Only admins create groups: Ada is one, Grace is not.
  await signIn(page, rhizome, "ada", "Ada Lovelace", true);
  const grace = await otherPerson(browser, baseURL ?? "");
  await signIn(grace, rhizome, "grace", "Grace Hopper");
  await grace.goto("/groups");
  await expect(grace.getByTestId("admins-create-groups")).toBeVisible();
  await expect(grace.getByTestId("new-group-form")).toHaveCount(0);

  // Ada makes a group and adds Grace to it.
  await page.goto("/groups");
  const newGroup = page.getByTestId("new-group-form");
  await newGroup.getByLabel("Username").fill("drone-team");
  await newGroup.getByLabel("Display name").fill("Drone team");
  await newGroup.getByRole("button", { name: "Create group" }).click();
  await expect(page).toHaveURL(/\/groups\/drone-team$/);
  const addMember = page.getByTestId("add-group-member-form");
  await addMember.getByLabel("Username").fill("grace");
  await addMember.getByRole("button", { name: "Add" }).click();
  await expect(page.getByTestId("group-member-row")).toHaveCount(2);

  // Ada moves a private project of hers to the group.
  expect(await createNewProject(page, "Rover")).toBe("ada/rover");
  await page.goto("/projects/ada/rover/settings");
  await page.getByRole("radio", { name: /Private/ }).check();
  await expect(page.getByRole("radio", { name: /Private/ })).toBeChecked();
  await page.getByLabel("Move to").selectOption("drone-team");
  await page.getByRole("button", { name: "Move project" }).click();
  await answerAppDialog(page);
  await expect(page).toHaveURL(/\/projects\/drone-team\/rover\/settings$/);

  // Grace finds it among her groups' projects, and may edit it.
  await grace.goto("/projects");
  await expect(
    grace.getByRole("heading", { name: "Your groups' projects" }),
  ).toBeVisible();
  await expect(grace.getByText("Rover")).toBeVisible();
  await grace.goto("/projects/ada/rover/overview");
  await expect(grace).toHaveURL(/\/projects\/drone-team\/rover\/overview$/);
  await expect(
    grace.getByTestId("lock-badge").getByRole("button", { name: "Not locked" }),
  ).toBeVisible();
});

test("an admin has owner options on another user's private project", async ({
  page,
  browser,
  baseURL,
  rhizome,
}) => {
  const grace = await otherPerson(browser, baseURL ?? "");
  await signIn(grace, rhizome, "grace", "Grace Hopper");
  const id = await createNewProject(grace, "Drone");
  expect(id).toBe("grace/drone");
  // Leaving would only let the lock lapse with its lease: unlock instead.
  await letGo(grace);
  await grace.goto(`/projects/${id}/settings`);
  const visibilitySaved = grace.waitForResponse(
    (response) =>
      response.url().endsWith(`/api/projects/${id}`) &&
      response.request().method() === "PATCH",
  );
  await grace.getByRole("radio", { name: /Private/ }).check();
  expect((await visibilitySaved).ok()).toBe(true);
  await expect(grace.getByRole("radio", { name: /Private/ })).toBeChecked();
  await grace.goto("/projects");

  await signIn(page, rhizome, "ada", "Ada Lovelace", true);
  await page.goto(`/projects/${id}/settings`);
  await expect(page.getByRole("radio", { name: /Private/ })).toBeChecked();
  await expect(page.getByTestId("add-member-form")).toBeVisible();
  await page.goto(`/projects/${id}/overview`);
  await expect(
    page.getByTestId("lock-badge").getByRole("button", { name: "Not locked" }),
  ).toBeVisible();
  await page.goto(`/projects/${id}/settings`);
  await expect(
    page.getByRole("button", { name: "Rename project" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Delete project" }).click();
  await answerAppDialog(page);
  await expect(page).toHaveURL(/\/projects$/);
  const trash = page.getByTestId("trash");
  await expect(trash).toContainText("Trash (1)");
  await trash.getByText("Trash (1)").click();
  await trash.getByRole("button", { name: "Restore" }).click();
  await expect(trash).toBeHidden();

  await page.goto(`/projects/${id}/settings`);
  await page.getByRole("button", { name: "Delete project" }).click();
  await answerAppDialog(page);
  await expect(page).toHaveURL(/\/projects$/);
  await expect(trash).toContainText("Trash (1)");
  await trash.getByText("Trash (1)").click();
  await trash.getByRole("button", { name: "Delete for good" }).click();
  await answerAppDialog(page);
  await expect(trash).toBeHidden();

  await grace.goto(`/projects/${id}/overview`);
  await expect(grace.getByText("Project not found")).toBeVisible();
});
