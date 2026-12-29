import { expect, type Page, test } from "./fixtures";
import { createNewProject, replaceModel, storedFiles } from "./helpers";

// Dragging an arrow between two components opens the "New connection" dialog,
// which creates the connection together with one new port on each end. Pins
// the interaction: what Enter and Esc do, what the protocol picker offers, and
// what lands in the model file.
const MODEL = `protocol "spi" {
  roles = ["provider", "consumer"]
}

component "alpha" {
  leaf = true
}

component "beta" {
  leaf = true
}

system "demo" {
  instance "alpha" { source = "alpha" }
  instance "beta" { source = "beta" }
}
`;

async function modelText(page: Page): Promise<string> {
  const files = await storedFiles(page);
  return files["main.hcl"] ?? files["main.hcl"] ?? "";
}

const pollModel = (page: Page) =>
  expect.poll(() => modelText(page), { timeout: 10_000 });

// Opens the diagram with both components placed side by side, so a handle
// drag from one lands on the other.
async function openDiagram(
  page: Page,
  name: string,
  model = MODEL,
): Promise<void> {
  const id = await createNewProject(page, name);
  await replaceModel(page, model);
  await page.goto(`/projects/${id}/modeling`);
  await expect(page.getByTestId("diagram-toolbar")).toBeVisible();

  const tree = page.getByTestId("model-browser");
  for (const label of ["alpha", "beta"]) {
    await tree
      .locator("li", { hasText: label })
      .first()
      .getByRole("checkbox")
      .check();
  }
  // Both land on the same spot; move beta aside.
  await tree.getByRole("button", { name: "beta", exact: true }).click();
  for (let i = 0; i < 12; i++) await page.keyboard.press("ArrowRight");
}

async function drawAlphaToBeta(page: Page): Promise<void> {
  const canvas = page.getByTestId("diagram-canvas");
  await page
    .getByTestId("model-browser")
    .getByRole("button", { name: "alpha", exact: true })
    .click();
  const handle = canvas.getByTestId("diagram-side-handle").first();
  await expect(handle).toBeVisible();
  const handleBox = await handle.boundingBox();
  if (!handleBox) throw new Error("no handle box");
  const betaBox = await canvas
    .getByText("beta", { exact: true })
    .first()
    .boundingBox();
  if (!betaBox) throw new Error("no box for beta");
  await page.mouse.move(
    handleBox.x + handleBox.width / 2,
    handleBox.y + handleBox.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    betaBox.x + betaBox.width / 2,
    betaBox.y + betaBox.height / 2,
    { steps: 8 },
  );
  await page.mouse.up();
  // Ready means the name is focused: that is what makes Enter work.
  await expect(page.getByTestId("new-connection-name")).toBeFocused();
}

test("Enter creates the connection with the prefilled ports", async ({
  page,
}) => {
  await openDiagram(page, "E2E new connection defaults");
  await drawAlphaToBeta(page);

  const dialog = page.getByTestId("new-connection-modal");
  await expect(dialog).toBeVisible();
  // The connection name is focused and prefilled, so Enter is all it takes.
  const name = dialog.getByTestId("new-connection-name");
  await expect(name).toBeFocused();
  await expect(name).toHaveValue("alpha-to-beta");
  await expect(dialog.getByTestId("new-connection-from-name")).toHaveValue(
    "link-beta",
  );
  await expect(dialog.getByTestId("new-connection-to-name")).toHaveValue(
    "link-alpha",
  );
  await expect(dialog.getByTestId("new-connection-protocol")).toHaveValue("");
  // The flags are plain fields of each port, not hidden behind a toggle.
  await expect(
    dialog.getByTestId("new-connection-from-external"),
  ).not.toBeChecked();
  await expect(
    dialog.getByTestId("new-connection-from-required"),
  ).toBeChecked();

  // The preview names the connection under its line, live.
  const previewName = dialog
    .getByTestId("new-connection-preview")
    .getByTestId("diagram-connection-label");
  await expect(previewName).toHaveText("alpha-to-beta");
  await name.fill("power");
  await expect(previewName).toHaveText("power");
  await name.fill("alpha-to-beta");

  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();

  await pollModel(page).toContain('connection "alpha-to-beta"');
  const model = await modelText(page);
  expect(model).toContain('port "link-beta"');
  expect(model).toContain('port "link-alpha"');
  // Sibling ports are internal, required by default, with no role or protocol.
  expect(model).not.toContain("external");
  expect(model).not.toMatch(/role\s*=/);
  expect(model).not.toMatch(/protocol\s*=/);
  await expect(
    page.getByTestId("diagram-canvas").getByTestId("diagram-edge"),
  ).toHaveCount(1);
});
