import {
  createFromExample,
  createNewProject,
  replaceModel,
  waitForStored,
} from "./helpers";
import { expect, test } from "./fixtures";
import type { Locator } from "@playwright/test";

// A project's history in database mode (proposal 0007, task 0007.6): every
// save is a revision; any page opens read-only at a past revision or
// baseline, a revision can be restored, and Code compares with a baseline.

/** Opens the editing session holding `row`, unless it is open already. */
async function openSession(row: Locator): Promise<void> {
  const details = row.locator("xpath=ancestor::details");
  if ((await details.getAttribute("open")) === null) {
    await details.locator("summary").click();
  }
}

const ONE = `system "one" {
}
`;

const TWO = `system "two" {
}
`;

test("browses, baselines, compares and restores a project's history", async ({
  page,
}) => {
  const id = await createNewProject(page, "Drone");
  await replaceModel(page, ONE);
  await replaceModel(page, TWO);
  await waitForStored(page, (files) => files["main.hcl"] === TWO);

  // The History page lists the saves, newest first.
  await page.goto(`/projects/${id}/overview`);
  await page.getByRole("link", { name: "History" }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${id}/history$`));
  const rows = page.getByTestId("revision-row");
  await expect(rows.first()).toContainText("latest");
  // Revisions and files show once their editing session is opened.
  await expect(rows.first()).toBeHidden();
  await openSession(rows.first());

  // The latest save swapped system "one" for "two": the server worked out
  // what changed in model terms, and it sits next to the files.
  const model = rows.first().getByTestId("model-diff");
  await expect(model).toContainText("Model: 1 added, 1 removed");
  await expect(model).toContainText("added system two");
  await expect(model).toContainText("removed system one");

  // The revision before the latest held system "one": name it a baseline.
  const second = rows.nth(1);
  const number = /#(\d+)/.exec((await second.textContent()) ?? "")?.[1] ?? "";
  expect(number).not.toBe("");
  await openSession(second);
  await second
    .getByRole("button", { name: `More for revision ${number}` })
    .click();
  await second.getByRole("button", { name: "Create a baseline here" }).click();
  const form = page.getByTestId("baseline-form");
  await form.getByLabel("Name").fill("PDR");
  await form.getByLabel("Description").fill("Preliminary design review");
  await form.getByRole("button", { name: "Create baseline" }).click();
  const baseline = page.getByTestId("baseline-row");
  await expect(baseline).toContainText("PDR");
  await expect(second.getByTestId("baseline-marker")).toHaveText("PDR");

  // Every page opens at the baseline, read-only, and the navbar keeps it.
  await baseline.getByRole("link", { name: "View" }).click();
  await expect(page).toHaveURL(/\/overview\?baseline=pdr$/);
  const banner = page.getByTestId("past-state-banner");
  await expect(banner).toContainText(`Baseline PDR · revision ${number}`);
  await page.getByRole("link", { name: "Code" }).first().click();
  await expect(page).toHaveURL(/\/code\?baseline=pdr$/);
  await expect(page.locator(".monaco-editor .view-lines")).toContainText(
    /system\s"one"/,
  );
  await expect(banner).toBeVisible();

  // Back to the latest: the banner goes, the newest content is back.
  await banner.getByRole("link", { name: "Back to latest" }).click();
  await expect(page).toHaveURL(/\/code$/);
  await expect(banner).toHaveCount(0);
  await expect(page.locator(".monaco-editor .view-lines")).toContainText(
    /system\s"two"/,
  );

  // Code compares the latest with the baseline, file by file.
  await page.goto(`/projects/${id}/history`);
  await page
    .getByTestId("baseline-row")
    .getByRole("link", { name: "Compare with latest" })
    .click();
  await expect(page).toHaveURL(/\/code\?compareBaseline=pdr$/);
  await expect(page.getByTestId("compare-bar")).toContainText(
    "Comparing with baseline PDR",
  );
  await expect(page.getByTestId("compare-summary")).toContainText(
    "1 file differs",
  );
  await expect(
    page.getByTestId("monaco-diff-editor").locator(".monaco-diff-editor"),
  ).toBeVisible();

  // Restoring that revision saves its content as a new revision.
  await page.goto(`/projects/${id}/overview?revision=${number}`);
  await expect(banner).toContainText(`Revision ${number}`);
  await banner.getByTestId("past-state-restore").click();
  await expect(page).toHaveURL(/\/overview$/);
  await waitForStored(page, (files) => files["main.hcl"] === ONE);
  await page.goto(`/projects/${id}/history`);
  await expect(page.getByTestId("revision-row").first()).toContainText(
    `Restored revision ${number}`,
  );
});

test("the creator of a new project baselines it without reloading", async ({
  page,
  rhizome,
}) => {
  await rhizome("users", "add", "ada", "--name", "Ada", "--admin");
  const link = (await rhizome("users", "sign-in-link", "ada")).trim();
  await page.goto(link);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/projects$/);
  await expect(
    page.getByRole("alert").filter({ hasText: "Signed in as Ada" }),
  ).toBeVisible();

  // Straight from creation to History, inside the app: no fresh listing
  // told the page Ada's role yet, yet she owns what she just made.
  await createFromExample(page, /Quadcopter/i, "Quad");
  await page.getByRole("link", { name: "Overview" }).first().click();
  await page.getByRole("link", { name: "History" }).click();
  await openSession(page.getByTestId("revision-row").first());
  await expect(page.getByTestId("revision-row").first()).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Baseline the latest" }),
  ).toBeVisible();
});
