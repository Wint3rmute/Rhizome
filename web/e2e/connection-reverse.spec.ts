import { expect, type Page, test } from "./fixtures";
import {
  createNewProject,
  replaceModel,
  seedView,
  storedFiles,
} from "./helpers";

// "Reverse direction" in the Connection Inspector swaps the connection's
// `from` and `to` in the model, keeps it selected, and one undo puts the
// original direction back.
const MODEL = `component "box" {
  leaf = true
  port "out" {}
  port "in" {}
}

system "home" {
  instance "a" { source = "box" }
  instance "b" { source = "box" }

  connection "feed" {
    from = "a/out"
    to   = "b/in"
  }
}
`;

/** The model file (the project's top-level `.hcl` source). */
async function modelFile(page: Page): Promise<string> {
  const files = await storedFiles(page);
  const entry = Object.entries(files).find(
    ([path]) => !path.includes("views/") && path.endsWith(".hcl"),
  );
  return entry?.[1] ?? "";
}

test("reversing a connection swaps from and to, with undo", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E connection reverse");
  await replaceModel(page, MODEL);
  await seedView(page, id, "main.hcl", 'view "main" {\n  system = "home"\n}\n');
  await page.goto(`/projects/${id}/modeling/main.hcl`);
  await expect(page.getByTestId("diagram-toolbar")).toBeVisible();

  const tree = page.getByTestId("modeling-pane-right");
  const canvas = page.getByTestId("diagram-canvas");
  for (const name of ["a", "b"]) {
    await tree
      .locator("li")
      .filter({ has: page.getByRole("button", { name, exact: true }) })
      .last()
      .getByRole("checkbox")
      .first()
      .check();
  }
  await tree.getByRole("button", { name: "b", exact: true }).click();
  for (let i = 0; i < 12; i++) await page.keyboard.press("ArrowRight");

  await canvas
    .getByTestId("diagram-edge")
    .filter({ hasText: "feed" })
    .first()
    .click({ force: true });
  const inspector = page.getByTestId("connection-inspector");
  await expect(inspector.getByLabel("Connection name")).toHaveValue("feed");
  await expect(inspector.getByTestId("connection-from-component")).toHaveText(
    "a",
  );
  await expect(
    inspector.getByTestId("connection-from").getByLabel("Port name"),
  ).toHaveValue("out");

  const before = await modelFile(page);
  await inspector.getByRole("button", { name: "Reverse direction" }).click();

  await expect
    .poll(() => modelFile(page))
    .toMatch(/from\s+= "(\/home\/)?b\/in"/);
  expect(await modelFile(page)).toMatch(/to\s+= "(\/home\/)?a\/out"/);
  // Still selected, now showing the swapped ends.
  await expect(inspector.getByLabel("Connection name")).toHaveValue("feed");
  await expect(inspector.getByTestId("connection-from-component")).toHaveText(
    "b",
  );
  await expect(
    inspector.getByTestId("connection-from").getByLabel("Port name"),
  ).toHaveValue("in");
  await expect(inspector.getByTestId("connection-to-component")).toHaveText(
    "a",
  );
  await expect(
    inspector.getByTestId("connection-to").getByLabel("Port name"),
  ).toHaveValue("out");

  await canvas.click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+z");
  await expect.poll(() => modelFile(page)).toBe(before);
});

// The connection inspector edits the port at each end in place, writing to
// that end's component definition: a rename rewrites the connection's
// endpoint, and a role change lands on the port.
test("the connection inspector edits the ports at both ends", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E connection ports");
  await replaceModel(page, MODEL);
  await seedView(page, id, "main.hcl", 'view "main" {\n  system = "home"\n}\n');
  await page.goto(`/projects/${id}/modeling/main.hcl`);
  await expect(page.getByTestId("diagram-toolbar")).toBeVisible();

  const tree = page.getByTestId("modeling-pane-right");
  const canvas = page.getByTestId("diagram-canvas");
  for (const name of ["a", "b"]) {
    await tree
      .locator("li")
      .filter({ has: page.getByRole("button", { name, exact: true }) })
      .last()
      .getByRole("checkbox")
      .first()
      .check();
  }
  await tree.getByRole("button", { name: "b", exact: true }).click();
  for (let i = 0; i < 12; i++) await page.keyboard.press("ArrowRight");

  await canvas
    .getByTestId("diagram-edge")
    .filter({ hasText: "feed" })
    .first()
    .click({ force: true });
  const inspector = page.getByTestId("connection-inspector");
  const to = inspector.getByTestId("connection-to");

  await to.getByLabel("Role", { exact: true }).selectOption("consumer");
  await expect
    .poll(() => modelFile(page))
    .toMatch(/port "in" \{\s*role\s*= "consumer"/);

  const name = to.getByLabel("Port name");
  await name.fill("input");
  await name.press("Enter");
  await expect
    .poll(() => modelFile(page))
    .toMatch(/to\s+= "(\/home\/)?b\/input"/);
  // Still the same connection, now ending on the renamed port.
  await expect(inspector.getByLabel("Connection name")).toHaveValue("feed");
  await expect(to.getByLabel("Port name")).toHaveValue("input");
  await expect(to.getByRole("button", { name: "Delete port" })).toBeDisabled();
});
