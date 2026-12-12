import { expect, test } from "./fixtures";
import { createFromExample } from "./helpers";

// The modeling toolbar (grid toggle, zoom to fill, ...) is re-used on
// inventory/ and explore/ with only a subset of buttons: "Zoom to fill"
// and the "Grid" on/off swap. The remaining buttons must not show.
test("explore shows a minimal toolbar with only zoom-to-fill and grid toggle", async ({
  page,
}) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E explore toolbar",
  );
  await page.goto(`/projects/${id}/explore`);

  const toolbar = page.getByTestId("diagram-toolbar");
  await expect(toolbar).toBeVisible();
  await expect(
    toolbar.getByRole("button", { name: "Zoom to fill" }),
  ).toBeVisible();
  await expect(
    toolbar.getByRole("button", { name: "Grid", exact: true, pressed: true }),
  ).toBeVisible();

  await expect(
    toolbar.getByRole("button", { name: "Snap to Grid" }),
  ).toHaveCount(0);
  await expect(
    toolbar.getByRole("button", { name: "Auto layout" }),
  ).toHaveCount(0);
  await expect(
    toolbar.getByRole("button", { name: "+ Component" }),
  ).toHaveCount(0);
  await expect(toolbar.getByRole("button", { name: "+ Note" })).toHaveCount(0);
});

test("inventory shows a minimal toolbar with only zoom-to-fill and grid toggle", async ({
  page,
}) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E inventory toolbar",
  );
  await page.goto(`/projects/${id}/inventory`);

  const diagram = page.getByTestId("inventory-diagram");
  await expect(diagram).toBeVisible();
  const toolbar = diagram.getByTestId("diagram-toolbar");
  await expect(toolbar).toBeVisible();
  await expect(
    toolbar.getByRole("button", { name: "Zoom to fill" }),
  ).toBeVisible();
  await expect(
    toolbar.getByRole("button", { name: "Grid", exact: true, pressed: true }),
  ).toBeVisible();

  await expect(
    toolbar.getByRole("button", { name: "Snap to Grid" }),
  ).toHaveCount(0);
  await expect(
    toolbar.getByRole("button", { name: "Auto layout" }),
  ).toHaveCount(0);
});

test("explore grid toggle hides and shows the background grid", async ({
  page,
}) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E explore grid toggle",
  );
  await page.goto(`/projects/${id}/explore`);

  const toolbar = page.getByTestId("diagram-toolbar");
  await expect(toolbar).toBeVisible();
  const grid = page.getByTestId("diagram-grid");
  await expect(grid).toBeVisible();
  await toolbar
    .getByRole("button", { name: "Grid", exact: true, pressed: true })
    .click();
  await expect(grid).toBeHidden();
  await toolbar
    .getByRole("button", { name: "Grid", exact: true, pressed: false })
    .click();
  await expect(grid).toBeVisible();
});
