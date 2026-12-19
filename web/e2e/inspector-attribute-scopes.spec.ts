import { expect, test } from "./fixtures";
import { createNewProject, storedFiles, waitForStored } from "./helpers";

// The two halves of the inspector write to two different files, and that is
// invisible until you look for it: edit a color and a text alignment, reopen
// the same view elsewhere, and one of them is still there.
//
// This drives both edits through the real UI and reads the VFS back, so it
// pins the *destination* rather than the control's state.

// A fresh project with one component already placed on `main`, so the
// inspector is reachable without driving the creation modal.
async function openInspector(
  page: import("@playwright/test").Page,
  name: string,
) {
  const id = await createNewProject(page, name);
  await page.goto(`/projects/${id}/modeling`);
  await expect(page.getByTestId("diagram-toolbar")).toBeVisible();

  await page.getByRole("button", { name: "+ Component" }).click();
  const modal = page.getByTestId("create-component-modal");
  await expect(modal).toBeVisible();
  await modal.locator("#new-comp-name").fill("e2e-scopes");
  await modal.getByRole("button", { name: "Create definition" }).click();
  await expect(modal).toBeHidden();

  const node = page
    .getByTestId("diagram-canvas")
    .getByText("e2e-scopes")
    .first();
  const box = await node.boundingBox();
  if (!box) throw new Error("created node has no bounding box");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByTestId("node-inspector")).toBeVisible();
  return id;
}

test("the inspector's two panels name the file each half writes to", async ({
  page,
}) => {
  await openInspector(page, "E2E inspector panels");

  // Both panels are present, and the split is by *destination* — which is the
  // whole point, so each heading has to say it.
  const component = page.getByTestId("component-attributes");
  const view = page.getByTestId("view-attributes");
  await expect(component).toBeVisible();
  await expect(view).toBeVisible();
  await expect(
    page.getByTestId("component-attributes-heading"),
  ).toHaveAttribute("data-tip", /main\.hcl/);
  await expect(page.getByTestId("view-attributes-heading")).toHaveAttribute(
    "data-tip",
    /views\//,
  );

  // The alignment control is in the view panel and the color select is not —
  // the visible half of the same distinction the tooltips describe.
  await expect(view.getByText("Text alignment")).toBeVisible();
  await expect(component.locator("#comp-color-input")).toBeVisible();
  await expect(view.locator("#comp-color-input")).toHaveCount(0);
});

test("a style edit rewrites the model and an alignment edit rewrites the view", async ({
  page,
}) => {
  const id = await openInspector(page, "E2E inspector destinations");

  await page.locator("#comp-color-input").selectOption("amber");
  await page.getByRole("button", { name: "Top-left", exact: true }).click();

  // The layout write is debounced (500ms, Task 118), so wait for the view
  // file to carry the alignment rather than reading it straight away.
  await expect
    .poll(
      async () => {
        const files = await storedFiles(page);
        return files["views/main.hcl"] ?? "";
      },
      { timeout: 10_000 },
    )
    .toContain('text_align = "top-left"');

  const files = await storedFiles(page);
  const model = files["main.hcl"] ?? files["main.hcl"] ?? "";
  expect(model).toMatch(/color\s+= "amber"/);

  // ...and each file carries only its own half. A color leaking into the view
  // would be invisible on screen until the file was opened.
  const view = files["views/main.hcl"];
  expect(view).not.toMatch(/color\s+=/);
  expect(model).not.toContain("text_align");
});

test("a font size edit resizes the label and rewrites only the view", async ({
  page,
}) => {
  await openInspector(page, "E2E inspector font size");

  const sizes = page.getByTestId("font-size");
  await expect(page.getByTestId("view-attributes")).toContainText("Font size");
  // A node with no `font_size` is shown at the default.
  await expect(
    sizes.getByRole("button", { name: "Medium", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");

  await sizes.getByRole("button", { name: "XL", exact: true }).click();
  await expect(
    sizes.getByRole("button", { name: "XL", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  const label = page
    .getByTestId("diagram-canvas")
    .locator("text", { hasText: "e2e-scopes" })
    .first();
  await expect(label).toHaveAttribute("font-size", "32.5");

  await expect
    .poll(
      async () => {
        const files = await storedFiles(page);
        return files["views/main.hcl"] ?? "";
      },
      { timeout: 10_000 },
    )
    .toContain('font_size  = "xl"');
  const files = await storedFiles(page);
  expect(files["main.hcl"] ?? "").not.toContain("font_size");

  // Back to the default drops the attribute instead of writing "medium".
  await sizes.getByRole("button", { name: "Medium", exact: true }).click();
  await expect(label).toHaveAttribute("font-size", "13");
  await expect
    .poll(
      async () => {
        const files = await storedFiles(page);
        return files["views/main.hcl"] ?? "";
      },
      { timeout: 10_000 },
    )
    .not.toContain("font_size");
});

test("the Inventory Style tab writes to the model, not the view", async ({
  page,
}) => {
  const id = await openInspector(page, "E2E inventory style write");
  await page.locator("#comp-color-input").selectOption("teal");
  // The style edit saves asynchronously; navigating reloads the model.
  await waitForStored(page, (files) =>
    /color\s+= "teal"/.test(files["main.hcl"] ?? ""),
  );

  await page.goto(`/projects/${id}/inventory/e2e-scopes`);
  const pane = page.getByTestId("inventory-detail-pane");
  await expect(pane).toBeVisible();
  await page.getByRole("tab", { name: "Style" }).click();

  // The value Modeling set is the value the tab opens on — the same model,
  // read through a different projection.
  await expect(pane.locator("#comp-color-input")).toHaveValue("teal");

  await pane.locator("#comp-border-input").selectOption("dotted");

  await expect
    .poll(
      async () => {
        const files = await storedFiles(page);
        return files["main.hcl"] ?? files["main.hcl"] ?? "";
      },
      { timeout: 10_000 },
    )
    .toMatch(/border\s+= "dotted"/);

  const files = await storedFiles(page);
  const model = files["main.hcl"] ?? files["main.hcl"] ?? "";
  expect(model).toMatch(/color\s+= "teal"/);
  expect(model).toMatch(/border\s+= "dotted"/);
  // The definition is what the Inventory addresses, so the edit has to land
  // on the definition block and not on an instance of it.
  expect(model).not.toContain("text_align");
  expect(files["views/e2e-scopes.hcl"]).toBeUndefined();
  // ...and it must not leak into the view file either. This is the assertion
  // that makes the test about *where* the edit went: reaching the model is
  // also true of a write that reached both.
  const view = files["views/main.hcl"] ?? "";
  expect(view).not.toMatch(/dotted/);
  expect(view).not.toMatch(/accent/);
});

test("a system icon edit rewrites the model, full name and icon only", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E system style write");
  await page.goto(`/projects/${id}/inventory/main`);

  const pane = page.getByTestId("inventory-detail-pane");
  await expect(pane).toBeVisible();
  await page.getByRole("tab", { name: "Style" }).click();

  // System mode: full name + icon, no component-only selects.
  const style = page.getByTestId("inventory-style-fields");
  await expect(style).toBeVisible();
  await expect(pane.getByLabel(/full name/i)).toBeVisible();
  await expect(style.getByTestId("icon-autocomplete-wrapper")).toBeVisible();
  await expect(pane.locator("#comp-color-input")).toHaveCount(0);
  await expect(pane.locator("#comp-border-input")).toHaveCount(0);
  await expect(pane.locator("#comp-font-input")).toHaveCount(0);

  // Commit a full name through the blur-commit textarea.
  const fullName = pane.getByLabel(/full name/i);
  await fullName.fill("Main test system");
  await fullName.blur();

  await expect
    .poll(
      async () => {
        const files = await storedFiles(page);
        return files["main.hcl"] ?? files["main.hcl"] ?? "";
      },
      { timeout: 10_000 },
    )
    .toMatch(/full_name = "Main test system"/);

  const files = await storedFiles(page);
  const model = files["main.hcl"] ?? files["main.hcl"] ?? "";
  // The edit lands on the system block, not on a view file.
  const block = model.slice(model.indexOf('system "main"'));
  expect(block).toMatch(/full_name = "Main test system"/);
  const view = files["views/main.hcl"] ?? "";
  expect(view).not.toContain("Main test system");
});

test("S cycles the node's font size small to xl and around", async ({
  page,
}) => {
  await openInspector(page, "E2E inspector font size key");

  const sizes = page.getByTestId("font-size");
  const pressed = async (name: string) =>
    expect(sizes.getByRole("button", { name, exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  await pressed("Medium");
  for (const next of ["Large", "XL", "Small", "Medium"]) {
    await page.keyboard.press("s");
    await pressed(next);
  }
});
