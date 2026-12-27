import { expect, test, type Page } from "./fixtures";
import { createFromExample, storedFiles, waitForStored } from "./helpers";

// Editing Flows (proposal 0008, task 0008.6) on the Flows page: create a
// Flow, add, reorder and delete steps, toggle highlights on the canvas and
// through the search, undo and redo, reload, and check the saved file and
// the order the player walks. Editing a Flow never writes a view.

const FILE = "flows/signal-tour.hcl";

const SAVED = `flow {
  full_name   = "Signal tour"

  step "step-1" {
    full_name   = "Overview"
    view        = "mission"

    highlight {
      instances   = ["mission/ground-station/pc"]
      connections = ["mission/drone-control"]
    }
  }

  step "step-3" {
    full_name   = "Last"
    view        = "quadcopter"
  }

  step "step-2" {
    full_name   = "Quadcopter"
    view        = "quadcopter"
  }
}
`;

function views(files: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(files).filter(([path]) => path.startsWith("views/")),
  );
}

function steps(page: Page) {
  return page.getByTestId("flow-editor-steps").getByRole("button");
}

async function expectSteps(page: Page, titles: string[]): Promise<void> {
  await expect(steps(page)).toHaveCount(titles.length);
  for (const [i, title] of titles.entries()) {
    await expect(steps(page).nth(i)).toContainText(title);
  }
}

async function setTitle(page: Page, title: string): Promise<void> {
  const field = page.getByLabel("Step title");
  await field.fill(title);
  await field.press("Enter");
  await expect(
    page.getByTestId("flow-editor-steps").locator('[aria-current="step"]'),
  ).toContainText(title);
}

async function changeView(page: Page, view: string): Promise<void> {
  await page.getByRole("button", { name: "Change view" }).click();
  // The search box takes focus as the dialog opens: type and pick.
  const search = page
    .getByTestId("flow-view-picker")
    .getByRole("combobox", { name: "Search views" });
  await expect(search).toBeFocused();
  await page.keyboard.type(view);
  await page
    .getByTestId("flow-view-options")
    .getByRole("option", { name: view, exact: true })
    .click();
  await expect(page.getByTestId("flow-editor-view")).toContainText(view);
}

async function stored(page: Page): Promise<string | undefined> {
  return (await storedFiles(page))[FILE];
}

function highlights(page: Page) {
  return page.getByTestId("flow-editor-highlights").locator("li");
}

test("builds a Flow, then plays it in the saved order", async ({ page }) => {
  const id = await createFromExample(page, /Quadcopter Drone/, "E2E editor");
  const before = views(await storedFiles(page));

  // New Flow: a name and the first view; it opens in edit mode.
  await page.goto(`/projects/${id}/flows`);
  await page.getByRole("button", { name: "New Flow" }).click();
  const dialog = page.getByTestId("new-flow-modal");
  await dialog.getByLabel("Name").fill("Signal tour");
  await dialog.getByLabel("First view").selectOption("mission");
  await dialog.getByTestId("new-flow-create").click();
  await expect(page).toHaveURL(/\/flows\/signal-tour\/edit/);
  await expectSteps(page, ["step-1"]);

  await setTitle(page, "Overview");

  // Clicking an instance or a connection toggles its highlight.
  await page
    .getByRole("link", { name: "Highlight mission/ground-station/pc" })
    .click();
  await expect(highlights(page)).toHaveCount(1);
  await expect(highlights(page)).toContainText("mission/ground-station/pc");
  // An elbow route's box centre is often off the line, so the click goes to
  // the route's own element.
  await page
    .getByTestId("diagram-edge")
    .filter({ hasText: "drone-control" })
    .dispatchEvent("click");
  await expect(highlights(page)).toHaveCount(2);
  await expect(
    page
      .getByTestId("diagram-edge")
      .filter({ has: page.locator('path[stroke="var(--accent)"]') }),
  ).toHaveCount(1);
  // A second click takes it off again; undo puts it back.
  await page
    .getByRole("link", {
      name: "Remove highlight from mission/ground-station/pc",
    })
    .click();
  await expect(highlights(page)).toHaveCount(1);
  await page.keyboard.press("Control+z");
  await expect(highlights(page)).toHaveCount(2);

  // The search finds what the view's system holds; ticking highlights it.
  const search = page.getByLabel("Search instances and connections");
  await search.fill("transmitter");
  await page
    .getByTestId("flow-highlight-results")
    .getByLabel("mission/ground-station/transmitter")
    .check();
  await expect(highlights(page)).toHaveCount(3);
  await highlights(page)
    .filter({ hasText: "mission/ground-station/transmitter" })
    .getByRole("checkbox")
    .uncheck();
  await expect(highlights(page)).toHaveCount(2);
  await search.fill("");

  // New step: after the current one, on the same view.
  await page.getByRole("button", { name: "+ New step" }).click();
  await expectSteps(page, ["Overview", "step-2"]);
  await expect(page.getByTestId("flow-editor-view")).toContainText("mission");
  await expect(page.getByTestId("flow-editor-highlights")).toHaveCount(0);
  await changeView(page, "quadcopter");
  await setTitle(page, "Quadcopter");
  await page.getByRole("button", { name: "+ New step" }).click();
  await expect(page.getByLabel("Step title")).toHaveAttribute(
    "placeholder",
    "step-3",
  );
  await expect(page.getByTestId("flow-editor-view")).toContainText(
    "quadcopter",
  );
  await setTitle(page, "Last");
  await expectSteps(page, ["Overview", "Quadcopter", "Last"]);

  // Reorder with the keyboard: Alt+Up on the step.
  await steps(page).nth(2).focus();
  await page.keyboard.press("Alt+ArrowUp");
  await expectSteps(page, ["Overview", "Last", "Quadcopter"]);

  // Delete a step, undo it, redo it, undo again.
  await steps(page).nth(2).click();
  await page.getByRole("button", { name: "Delete step" }).click();
  await expectSteps(page, ["Overview", "Last"]);
  await steps(page).nth(0).focus();
  await page.keyboard.press("Control+z");
  await expectSteps(page, ["Overview", "Last", "Quadcopter"]);
  await page.keyboard.press("Control+Shift+z");
  await expectSteps(page, ["Overview", "Last"]);
  await page.keyboard.press("Control+z");
  await expectSteps(page, ["Overview", "Last", "Quadcopter"]);

  // Clear highlights shows the whole view; undo brings them back.
  await steps(page).nth(0).click();
  await page.getByRole("button", { name: "Clear highlights" }).click();
  await expect(page.getByTestId("flow-editor-highlights")).toHaveCount(0);
  await steps(page).nth(0).focus();
  await page.keyboard.press("Control+z");
  await expect(highlights(page)).toHaveCount(2);

  // The file holds the Flow in order, canonical, and survives a reload.
  await waitForStored(page, (files) => files[FILE] === SAVED);
  await page.reload();
  await expectSteps(page, ["Overview", "Last", "Quadcopter"]);
  expect(await stored(page)).toBe(SAVED);

  // Done plays from the current step; Edit comes back to it.
  await steps(page).nth(1).click();
  await page.getByRole("link", { name: "Done" }).click();
  await expect(page).toHaveURL(/\/flows\/signal-tour\/play\/step-3$/);
  const panel = page.getByTestId("flow-step-panel");
  await expect(panel.getByTestId("flow-step-title")).toHaveText("Last");
  await panel.getByRole("link", { name: "Edit" }).click();
  await expect(page).toHaveURL(/\/flows\/signal-tour\/edit\?step=step-3$/);
  await expect(page.getByLabel("Step title")).toHaveValue("Last");

  // The player walks the saved order.
  await page.goto(`/projects/${id}/flows/signal-tour/play`);
  for (const title of ["Overview", "Last", "Quadcopter"]) {
    await expect(panel.getByTestId("flow-step-title")).toHaveText(title);
    await page.keyboard.press("ArrowRight");
  }

  // Editing a Flow never writes a view.
  expect(views(await storedFiles(page))).toEqual(before);
});

test("renames and deletes a Flow, in edit mode and from the list", async ({
  page,
}) => {
  const id = await createFromExample(page, /Quadcopter Drone/, "E2E delete");
  await page.goto(`/projects/${id}/flows/mission-signal-check/edit`);

  // The display name changes; the label, file and links stay.
  const name = page.getByLabel("Flow title");
  await name.fill("Signal walk");
  await name.press("Enter");
  await waitForStored(
    page,
    (files) =>
      files["flows/mission-signal-check.hcl"]?.includes(
        'full_name   = "Signal walk"',
      ) === true,
  );

  await page.getByRole("button", { name: "Delete Flow" }).click();
  await page.getByTestId("delete-flow-confirm").click();
  await expect(page).toHaveURL(new RegExp(`/projects/${id}/flows$`));
  const list = page.getByTestId("flow-list");
  await expect(list.getByRole("link", { name: /Signal walk/ })).toHaveCount(0);
  await waitForStored(
    page,
    (files) => !("flows/mission-signal-check.hcl" in files),
  );

  // Undo on the list brings it back… then, from its ⋯ menu, copy its link
  // and delete it.
  await page.keyboard.press("Control+z");
  await expect(list.getByRole("link", { name: /Signal walk/ })).toBeVisible();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await list.getByRole("button", { name: "More for Signal walk" }).click();
  await list.getByRole("button", { name: "Copy link" }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toMatch(new RegExp(`/projects/${id}/flows/mission-signal-check/play$`));
  await list.getByRole("button", { name: "More for Signal walk" }).click();
  await list.getByRole("button", { name: "Delete", exact: true }).click();
  await page.getByTestId("delete-flow-confirm").click();
  await expect(list.getByRole("link", { name: /Signal walk/ })).toHaveCount(0);
});

test("lists broken references so they can be removed", async ({ page }) => {
  const id = await createFromExample(page, /Quadcopter Drone/, "E2E broken");
  await page.goto(`/projects/${id}/flows/mission-signal-check/edit`);
  await steps(page).nth(1).click();
  // Point the step at another view: nothing it highlights fits any more.
  await changeView(page, "ground-control");
  const broken = page
    .getByTestId("flow-editor-highlights")
    .locator('li[data-status="missing"]');
  const targets = [
    "mission/drone/radio-rx",
    "mission/ground-station/transmitter",
    "mission/drone-control",
  ];
  await expect(broken).toHaveCount(targets.length);
  for (const target of targets) {
    await broken.filter({ hasText: target }).getByRole("checkbox").uncheck();
  }
  await expect(page.getByTestId("flow-editor-highlights")).toHaveCount(0);
});

test("a step description is written as rich text", async ({ page }) => {
  const id = await createFromExample(page, /Quadcopter Drone/, "E2E editor");
  const file = "flows/mission-signal-check.hcl";
  const before = (await storedFiles(page))[file] ?? "";
  await page.goto(`/projects/${id}/flows/mission-signal-check/edit`);
  const text = page.getByRole("textbox", { name: "Step description" });
  await text.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Send the **first** command.");
  await expect(text.locator("strong")).toHaveText("first");
  // Saved once the box is left, also by way of its own buttons.
  await page.getByRole("button", { name: "Switch to Markdown" }).click();
  await expect(text).toHaveValue("Send the **first** command.");
  expect((await storedFiles(page))[file]).toBe(before);
  await page.getByLabel("Step title").focus();
  await waitForStored(page, (files) =>
    (files[file] ?? "").includes("Send the **first** command."),
  );
  await page.getByLabel("Step title").blur();
  await page.keyboard.press("Control+z");
  await waitForStored(page, (files) => files[file] === before);
  await expect(text).toHaveValue(/ground station\.$/);
});
