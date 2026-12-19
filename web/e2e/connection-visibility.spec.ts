import { expect, test } from "./fixtures";
import {
  createNewProject,
  openSeededConnections,
  storedFiles,
  viewFile,
} from "./helpers";

// Hiding a connection removes it from the canvas and unchecks it in the
// sidebar; the state survives reload; unchecking and re-checking an endpoint
// keeps the connection hidden; the sidebar lists every in-system connection
// (drawn or hidden, placed or not) — unplaced ones stay listed unchecked.
test("hiding a connection removes it from the canvas and survives reload", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E connection visibility");

  await openSeededConnections(
    page,
    id,
    ["vis-a", "vis-b", "vis-c"],
    [
      { name: "link-ab", from: "vis-a", to: "vis-b" },
      { name: "link-bc", from: "vis-c", to: "vis-b" },
    ],
  );

  const canvas = page.getByTestId("diagram-canvas");

  // Both connections are drawn and listed, checked.
  await expect(canvas.getByTestId("diagram-edge")).toHaveCount(2);
  const rowAb = page.getByTestId("connection-row-link-ab");
  const rowBc = page.getByTestId("connection-row-link-bc");
  await expect(rowAb).toBeVisible();
  await expect(rowBc).toBeVisible();
  await expect(rowAb.getByRole("checkbox")).toBeChecked();
  await expect(rowBc.getByRole("checkbox")).toBeChecked();

  // Hiding removes it from the canvas and unchecks the sidebar row, and the
  // flag lands in the view file.
  await rowAb.getByRole("checkbox").uncheck();
  await expect(canvas.getByTestId("diagram-edge")).toHaveCount(1);
  await expect(rowAb.getByRole("checkbox")).not.toBeChecked();
  await expect(page.getByTestId("activity-hint")).toHaveText(
    "Connection link-ab hidden",
  );
  await expect(
    page.getByTestId("activity-hint").locator("code.inline-code"),
  ).toHaveText("link-ab");
  await expect
    .poll(async () => viewFile(await storedFiles(page)), { timeout: 10_000 })
    .toMatch(/hidden\s*=\s*true/);

  // Undo restores the edge and the check; redo hides it again — the toggle
  // rides the same layout undo stack as component checkboxes.
  await page.keyboard.press("Control+z");
  await expect(canvas.getByTestId("diagram-edge")).toHaveCount(2);
  await expect(rowAb.getByRole("checkbox")).toBeChecked();
  await page.keyboard.press("Control+y");
  await expect(canvas.getByTestId("diagram-edge")).toHaveCount(1);
  await expect(rowAb.getByRole("checkbox")).not.toBeChecked();

  // The state survives reload.
  await page.reload();
  await expect(page.getByTestId("diagram-toolbar")).toBeVisible();
  const canvasAfter = page.getByTestId("diagram-canvas");
  await expect(canvasAfter.getByTestId("diagram-edge")).toHaveCount(1);
  const rowAbAfter = page.getByTestId("connection-row-link-ab");
  const rowBcAfter = page.getByTestId("connection-row-link-bc");
  await expect(rowAbAfter).toBeVisible();
  await expect(rowBcAfter).toBeVisible();
  await expect(rowAbAfter.getByRole("checkbox")).not.toBeChecked();
  await expect(rowBcAfter.getByRole("checkbox")).toBeChecked();

  // Unchecking and re-checking an endpoint component keeps the connection
  // hidden: the flag survives the component leaving the view.
  const tree = page.getByTestId("modeling-pane-right");
  // vis-b's own row: other components' port rows (named after the
  // component they connect to) also contain the text "vis-b".
  const visBPlacement = tree
    .getByRole("button", { name: "vis-b", exact: true })
    .locator("xpath=parent::*")
    .getByRole("checkbox");
  await visBPlacement.uncheck();
  // With an endpoint unplaced, both connections stay listed but unchecked
  // (nothing placed to project through here — no badge either).
  await expect(page.getByTestId("connection-row-link-ab")).toBeVisible();
  await expect(page.getByTestId("connection-row-link-bc")).toBeVisible();
  await expect(
    page.getByTestId("connection-row-link-ab").getByRole("checkbox"),
  ).not.toBeChecked();
  await expect(
    page.getByTestId("connection-row-link-bc").getByRole("checkbox"),
  ).not.toBeChecked();
  await visBPlacement.check();
  // Both are listed again; the hidden one stays unchecked.
  await expect(page.getByTestId("connection-row-link-ab")).toBeVisible();
  await expect(page.getByTestId("connection-row-link-bc")).toBeVisible();
  await expect(
    page.getByTestId("connection-row-link-ab").getByRole("checkbox"),
  ).not.toBeChecked();
  await expect(
    page.getByTestId("connection-row-link-bc").getByRole("checkbox"),
  ).toBeChecked();
  await expect(canvasAfter.getByTestId("diagram-edge")).toHaveCount(1);

  // Showing it again redraws the edge and clears the flag from the file.
  await page
    .getByTestId("connection-row-link-ab")
    .getByRole("checkbox")
    .check();
  await expect(canvasAfter.getByTestId("diagram-edge")).toHaveCount(2);
  await expect
    .poll(async () => viewFile(await storedFiles(page)), { timeout: 10_000 })
    .not.toMatch(/hidden\s*=\s*true/);
});

// Delete/Backspace on a selected connection hides it from the view, the same
// way Delete hides a component: the edge leaves the canvas, the row stays
// listed but unchecked, and the connection stays in the model (Code still has
// it). Ctrl+Z brings the edge back.
test("Delete on a selected connection hides it instead of removing it", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E connection delete hides");

  await openSeededConnections(
    page,
    id,
    ["hide-a", "hide-b"],
    [{ name: "link-hide", from: "hide-a", to: "hide-b" }],
  );
  const canvas = page.getByTestId("diagram-canvas");
  const row = page.getByTestId("connection-row-link-hide");
  await expect(row).toBeVisible();
  await expect(canvas.getByTestId("diagram-edge")).toHaveCount(1);

  // Select the connection by clicking its edge, then press Delete.
  await canvas
    .getByTestId("diagram-edge")
    .first()
    .evaluate((el) =>
      el.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true }),
      ),
    );
  await expect(page.getByText("Delete connection")).toBeVisible();
  await page.keyboard.press("Delete");

  // Hidden, not deleted: the edge is gone, the row stays listed unchecked,
  // and the model still declares the connection.
  await expect(canvas.getByTestId("diagram-edge")).toHaveCount(0);
  await expect(row).toBeVisible();
  await expect(row.getByRole("checkbox")).not.toBeChecked();
  await expect
    .poll(async () => viewFile(await storedFiles(page)), { timeout: 10_000 })
    .toMatch(/hidden\s*=\s*true/);
  await expect
    .poll(
      async () => {
        const files = await storedFiles(page);
        const model = files["main.hcl"] ?? files["main.hcl"] ?? "";
        return model.includes('connection "link-hide"');
      },
      { timeout: 10_000 },
    )
    .toBe(true);

  // Undo brings the edge back.
  await page.keyboard.press("Control+z");
  await expect(canvas.getByTestId("diagram-edge")).toHaveCount(1);
  await expect(row.getByRole("checkbox")).toBeChecked();
});
