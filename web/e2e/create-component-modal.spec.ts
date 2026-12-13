import { expect, type Page, test } from "./fixtures";
import { createNewProject, storedFiles, waitForStored } from "./helpers";

// The "Create New Component" modal asks only for a name. The rest of the new
// definition (full name, style, tags, ports, its look in the open view) is
// folded under "Advanced", and whatever is set there is created with it.
// Regression: the icon, color, border, font and full name set in the modal
// were dropped on "Create definition".

const ATTRIBUTES = [
  'full_name = "Inertial sensor"',
  'icon        = "badge-minus"',
  'color       = "teal"',
  'border      = "dashed"',
  'font        = "bold"',
];

/** Fills the folded part of the modal, then folds it away again: what was
 * set must survive being hidden. */
async function setAdvancedAttributes(page: Page): Promise<void> {
  const modal = page.getByTestId("create-component-modal");
  const advanced = modal.getByRole("button", { name: /Advanced/ });
  await expect(advanced).toHaveAttribute("aria-expanded", "false");
  await expect(modal.locator("#comp-icon-input")).toBeHidden();
  await advanced.click();
  await expect(advanced).toHaveAttribute("aria-expanded", "true");
  await modal.locator("#comp-fullname-input").fill("Inertial sensor");
  await modal.locator("#comp-icon-input").fill("badge-minus");
  await modal.locator("#comp-color-input").selectOption("teal");
  await modal.locator("#comp-border-input").selectOption("dashed");
  await modal.locator("#comp-font-input").selectOption("bold");
  await advanced.click();
  await expect(modal.locator("#comp-icon-input")).toBeHidden();
}

function definitionBlock(hcl: string, label: string): string {
  const start = hcl.indexOf(`component "${label}" {`);
  if (start === -1) return "";
  return hcl.slice(start, hcl.indexOf("\n}", start));
}

test("a component created on the canvas keeps what was set under Advanced", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E create advanced");
  await page.goto(`/projects/${id}/modeling`);
  const canvas = page.getByTestId("diagram-canvas");
  await expect(page.getByTestId("diagram-toolbar")).toBeVisible();
  await expect(canvas).toBeVisible();

  // Double-click an empty spot of the canvas, away from its center.
  const box = await canvas.boundingBox();
  if (!box) throw new Error("canvas has no bounding box");
  await page.mouse.dblclick(box.x + box.width * 0.25, box.y + box.height * 0.7);
  const modal = page.getByTestId("create-component-modal");
  await expect(modal).toBeVisible();

  await modal.locator("#new-comp-name").fill("e2e-sensor");
  await setAdvancedAttributes(page);
  await modal.getByRole("button", { name: "Create definition" }).click();
  await expect(modal).toBeHidden();

  await waitForStored(page, (files) =>
    definitionBlock(files["main.hcl"] ?? "", "e2e-sensor").includes("icon"),
  );
  const definition = definitionBlock(
    (await storedFiles(page))["main.hcl"] ?? "",
    "e2e-sensor",
  );
  for (const attribute of ATTRIBUTES) {
    expect(definition).toContain(attribute);
  }

  // The canvas draws the new node (the only one) with them: a teal, dashed
  // outline and a bold label.
  await expect(
    canvas.locator('rect[stroke="var(--teal)"]').first(),
  ).toBeVisible();
  await expect(
    canvas.locator('rect[stroke-dasharray="6 4"]').first(),
  ).toBeVisible();
  await expect(
    canvas.locator('text[font-weight="bold"]').first(),
  ).toBeVisible();

  // Opened again, the modal starts folded, with nothing left over.
  await page.mouse.dblclick(box.x + box.width * 0.75, box.y + box.height * 0.7);
  await expect(modal).toBeVisible();
  const advanced = modal.getByRole("button", { name: /Advanced/ });
  await expect(advanced).toHaveAttribute("aria-expanded", "false");
  await advanced.click();
  await expect(modal.locator("#comp-icon-input")).toHaveValue("");
  await expect(modal.locator("#comp-color-input")).toHaveValue("default");
});

test("a definition created in the Inventory keeps what was set under Advanced", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E inventory create advanced");
  await page.goto(`/projects/${id}/inventory`);
  await page.getByRole("tab", { name: "Components" }).click();
  await page.getByTestId("inventory-add-entity").click();
  const modal = page.getByTestId("create-component-modal");
  await expect(modal).toBeVisible();

  await modal.locator("#new-comp-name").fill("e2e-sensor");
  await setAdvancedAttributes(page);
  await modal.getByRole("button", { name: "Create definition" }).click();
  await expect(modal).toBeHidden();
  await expect(page).toHaveURL(`/projects/${id}/inventory/e2e-sensor`);

  await waitForStored(page, (files) =>
    definitionBlock(files["main.hcl"] ?? "", "e2e-sensor").includes("icon"),
  );
  const definition = definitionBlock(
    (await storedFiles(page))["main.hcl"] ?? "",
    "e2e-sensor",
  );
  for (const attribute of ATTRIBUTES) {
    expect(definition).toContain(attribute);
  }
});
