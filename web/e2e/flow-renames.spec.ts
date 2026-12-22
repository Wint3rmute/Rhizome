import { expect, type Page, test } from "./fixtures";
import {
  answerAppDialog,
  appDialog,
  createFromExample,
  storedFiles,
} from "./helpers";

// Flows keep up with renames: renaming a connection Flow steps highlight and
// a view Flow steps open rewrites the steps, the Flow plays with nothing
// missing, and undo puts the Flow file back byte for byte. Deletes leave the
// steps alone but say which ones they affect.

const FLOW = "flows/mission-signal-check.hcl";

async function flowFile(page: Page): Promise<string> {
  return (await storedFiles(page))[FLOW] ?? "";
}

function diagramRow(page: Page, path: string) {
  return page
    .getByTestId("modeling-pane-left")
    .locator("li > div")
    .filter({
      has: page.getByRole("button", { name: path, exact: true }),
    });
}

test("renames follow into Flows, and one undo each puts them back", async ({
  page,
}) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E flow renames",
  );
  const original = await flowFile(page);
  expect(original).toContain('"mission/drone-control"');

  // Rename the connection the second step highlights, from its inspector.
  await page.goto(`/projects/${id}/modeling/mission.hcl`);
  const canvas = page.getByTestId("diagram-canvas");
  await canvas
    .getByTestId("diagram-edge")
    .filter({ hasText: "drone-control" })
    .getByTestId("diagram-connection-label")
    .click();
  const name = page
    .getByTestId("connection-inspector")
    .getByLabel("Connection name");
  await expect(name).toHaveValue("drone-control");
  await name.fill("uplink");
  await name.press("Enter");
  await expect.poll(() => flowFile(page)).toContain('"mission/uplink"');

  // Rename the view two steps open, from the Diagrams list.
  await diagramRow(page, "quadcopter.hcl").hover();
  await diagramRow(page, "quadcopter.hcl")
    .getByRole("button", { name: "Rename" })
    .click();
  await answerAppDialog(page, "quad");
  await expect.poll(() => flowFile(page)).toContain('view        = "quad"');
  const renamed = await flowFile(page);
  expect(renamed).not.toContain('"quadcopter"');
  await expect
    .poll(async () => (await storedFiles(page))["views/quad.hcl"])
    .toContain('view "quad"');

  // Every step plays with its view and nothing missing.
  await page.getByRole("link", { name: "Flows" }).first().click();
  await page
    .getByTestId("flow-list")
    .getByRole("link", { name: /Drone mission signal check/ })
    .click();
  const panel = page.getByTestId("flow-step-panel");
  for (let n = 1; n <= 6; n++) {
    await expect(panel.getByTestId("flow-step-count")).toHaveText(
      `Step ${String(n)} of 6`,
    );
    await expect(page.getByTestId("flow-view-missing")).toHaveCount(0);
    await expect(panel.getByTestId("flow-missing-targets")).toHaveCount(0);
    if (n === 3) {
      await expect(panel.getByTestId("flow-step-view")).toHaveText(
        "View: quad",
      );
    }
    if (n < 6) await panel.getByRole("button", { name: "Next" }).click();
  }

  // Undo both renames from Modeling (a client-side move keeps the history).
  await page.getByRole("link", { name: "Modeling" }).first().click();
  await expect(page.getByTestId("diagram-toolbar")).toBeVisible();
  await canvas.click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+z");
  await expect
    .poll(async () => (await storedFiles(page))["views/quadcopter.hcl"])
    .toContain('view "quadcopter"');
  await page.keyboard.press("Control+z");
  await expect.poll(() => flowFile(page)).toBe(original);
});

test("deleting a view or a connection lists the Flow steps that use it", async ({
  page,
}) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E flow deletes",
  );
  const original = await flowFile(page);
  await page.goto(`/projects/${id}/modeling/mission.hcl`);
  await expect(page.getByTestId("diagram-toolbar")).toBeVisible();

  // The view: the dialog names both steps that open it.
  await diagramRow(page, "quadcopter.hcl").hover();
  await diagramRow(page, "quadcopter.hcl")
    .getByRole("button", { name: "Delete" })
    .click();
  const details = appDialog(page).getByTestId("app-dialog-details");
  await expect(details.locator("li")).toHaveText([
    "Drone mission signal check: The receiver commands the flight controller",
    "Drone mission signal check: The flight controller drives the ESC",
  ]);
  await answerAppDialog(page, null);

  // The connection: its delete dialog names the step that highlights it.
  await page
    .getByTestId("connection-row-drone-control")
    .getByRole("button", { name: "Delete connection drone-control" })
    .click();
  const dialog = page.getByTestId("delete-connection-flow-steps");
  await expect(dialog.locator("li")).toHaveText([
    "Drone mission signal check: The operator sends a control command",
  ]);
  await page.keyboard.press("Escape");

  // Neither dialog wrote anything.
  expect(await flowFile(page)).toBe(original);
});

test("a view file removed in the Code editor is reported against the steps that open it", async ({
  page,
}) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E flow view gone",
  );
  const original = await flowFile(page);
  await page.goto(`/projects/${id}/code`);
  const bar = page.getByTestId("diagnostics-status-bar");
  await bar.getByRole("button", { name: "Expand diagnostics" }).click();
  const panel = page.getByTestId("diagnostics-panel");
  await expect(panel).not.toContainText("E025");
  // The open panel floats over the lower rows of the file tree.
  await bar.getByRole("button", { name: "Collapse diagnostics" }).click();

  // The Code editor, unlike Modeling, leaves Flows out of what it deletes.
  const row = page
    .getByTestId("code-workspace")
    .locator("li > div")
    .filter({ hasText: "quadcopter.hcl" });
  await row.hover();
  await row.getByRole("button", { name: "Delete" }).click();
  await answerAppDialog(page);

  await bar.getByRole("button", { name: "Expand diagnostics" }).click();
  await expect(panel).toContainText(
    "names the view quadcopter, which does not exist",
  );
  expect(await flowFile(page)).toBe(original);
});
