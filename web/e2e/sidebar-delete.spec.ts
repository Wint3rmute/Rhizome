import { expect, type Page, test } from "./fixtures";
import {
  createNewProject,
  openSeededConnections,
  replaceModel,
  storedFiles,
  answerAppDialog,
  appDialog,
} from "./helpers";

// The Components and Connections sidebars of Modeling each carry a trash
// button on hover. Clicking it removes the item from the system model (not
// just the view) after a confirm dialog. Cancelling leaves everything alone.

async function modelText(page: Page): Promise<string> {
  const files = await storedFiles(page);
  return files["main.hcl"] ?? files["main.hcl"] ?? "";
}

async function openModeling(page: Page, name: string): Promise<string> {
  const id = await createNewProject(page, name);
  await page.goto(`/projects/${id}/modeling`);
  await expect(page.getByTestId("diagram-toolbar")).toBeVisible();
  await expect(page.getByTestId("diagram-canvas")).toBeVisible();
  return id;
}

async function createComponent(page: Page, label: string): Promise<void> {
  await page.getByRole("button", { name: "+ Component" }).click();
  const modal = page.getByTestId("create-component-modal");
  await expect(modal).toBeVisible();
  await modal.locator("#new-comp-name").fill(label);
  await modal.getByRole("button", { name: "Create definition" }).click();
  await expect(modal).toBeHidden();
  // The server build creates asynchronously and selects the new node when
  // it lands. Wait for it, or the next click on empty canvas deselects
  // too early and the next component nests inside this one.
  await expect(
    page
      .getByTestId("diagram-canvas")
      .getByText(label, { exact: true })
      .first(),
  ).toBeVisible();
}

test("trash on a component row removes the instance from the model after confirm", async ({
  page,
}) => {
  await openModeling(page, "E2E sidebar delete component");
  await createComponent(page, "trash-a");

  const tree = page.getByTestId("modeling-pane-right");
  const row = tree.locator("li", { hasText: "trash-a" }).first();
  await expect(row).toBeVisible();
  await expect
    .poll(async () => (await modelText(page)).includes('instance "trash-a"'), {
      timeout: 10_000,
    })
    .toBe(true);

  // Cancel: nothing is removed.
  await row.hover();
  await row.getByRole("button", { name: "Delete component trash-a" }).click();
  await answerAppDialog(page, null);
  await expect(row).toBeVisible();
  expect(await modelText(page)).toContain('instance "trash-a"');

  // Confirm: the instance leaves the model and the row disappears.
  await row.hover();
  await row.getByRole("button", { name: "Delete component trash-a" }).click();
  await answerAppDialog(page);
  await expect(row).toBeHidden();
  await expect
    .poll(async () => (await modelText(page)).includes('instance "trash-a"'), {
      timeout: 10_000,
    })
    .toBe(false);
});

test("trash on a connection row removes the connection from the model after confirm", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E sidebar delete connection");
  await openSeededConnections(
    page,
    id,
    ["trash-b", "trash-c"],
    [{ name: "link-trash", from: "trash-b", to: "trash-c" }],
  );
  const row = page.getByTestId("connection-row-link-trash");
  await expect(row).toBeVisible();

  // Cancel: the connection stays.
  await row.hover();
  await row
    .getByRole("button", { name: "Delete connection link-trash" })
    .click();
  const modal = page.getByTestId("delete-connection-modal");
  await expect(modal).toBeVisible();
  await modal.getByRole("button", { name: "Cancel" }).click();
  await expect(modal).toBeHidden();
  await expect(row).toBeVisible();
  expect(await modelText(page)).toContain('connection "link-trash"');

  // Confirm: the connection leaves the model and its row disappears.
  await row.hover();
  await row
    .getByRole("button", { name: "Delete connection link-trash" })
    .click();
  await expect(modal).toBeVisible();
  await modal.getByTestId("delete-connection-confirm").click();
  await expect(row).toBeHidden();
  await expect
    .poll(
      async () => (await modelText(page)).includes('connection "link-trash"'),
      {
        timeout: 10_000,
      },
    )
    .toBe(false);
});

test("deleting a component that has a connection removes both, without a refusal", async ({
  page,
}) => {
  const id = await createNewProject(
    page,
    "E2E sidebar delete linked component",
  );
  await openSeededConnections(
    page,
    id,
    ["trash-d", "trash-e"],
    [{ name: "link-de", from: "trash-d", to: "trash-e" }],
  );

  const tree = page.getByTestId("modeling-pane-right");
  // The component's own row (not its whole <li>, which also holds its
  // "Ports (n)" group): hover reveals the trash button per row.
  const row = tree
    .getByRole("button", { name: "trash-d", exact: true })
    .locator("xpath=parent::*");
  await row.hover();
  await row.getByRole("button", { name: "Delete component trash-d" }).click();
  await answerAppDialog(page);

  // The instance and its connection both leave the model, and the model
  // accepts the change: no refusal toast appears.
  await expect(row).toBeHidden();
  // One poll for both: the saved model must lose the instance and its
  // connection together, never one without the other.
  await expect
    .poll(
      async () => {
        const text = await modelText(page);
        return (
          !text.includes('instance "trash-d"') &&
          !text.includes('connection "link-de"')
        );
      },
      { timeout: 10_000 },
    )
    .toBe(true);
  await expect(page.getByText("Change refused")).toBeHidden();
});

// A connection in `demo` reaches into `f`'s nested instance `mcu`. Deleting
// `mcu` is refused (the connection would dangle), so the refusal must come
// before any confirm prompt.
const REFUSED_MODEL = `component "cpu" {
  leaf = true
  port "p" {
    role = "provider"
  }
}

component "fc" {
  instance "mcu" { source = "cpu" }

  port "q" {
    role = "provider"
  }
}

system "demo" {
  instance "f" { source = "fc" }

  connection "link" {
    from = "/demo/f/mcu/p"
    to   = "/demo/f/q"
  }
}
`;

test("a component that cannot be deleted is refused without a confirm prompt", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E refused delete");
  await replaceModel(page, REFUSED_MODEL);
  await page.goto(`/projects/${id}/modeling`);
  await expect(page.getByTestId("diagram-toolbar")).toBeVisible();

  const tree = page.getByTestId("modeling-pane-right");
  // The component's own row (not its whole <li>, which also holds its
  // "Ports (n)" group): hover reveals the trash button per row.
  const row = tree
    .getByRole("button", { name: "mcu", exact: true })
    .locator("xpath=parent::*");
  await expect(row).toBeVisible();
  await row.hover();
  await row.getByRole("button", { name: "Delete component mcu" }).click();

  await expect(page.getByText("Change refused")).toBeVisible();
  await expect(appDialog(page)).toHaveCount(0);
  expect(await modelText(page)).toContain('instance "mcu"');
});
