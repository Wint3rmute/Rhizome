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
  await expect(inspector).toContainText("a.out");

  const before = await modelFile(page);
  await inspector.getByRole("button", { name: "Reverse direction" }).click();

  await expect
    .poll(() => modelFile(page))
    .toMatch(/from\s+= "(\/home\/)?b\/in"/);
  expect(await modelFile(page)).toMatch(/to\s+= "(\/home\/)?a\/out"/);
  // Still selected, now showing the swapped ends.
  await expect(inspector.getByLabel("Connection name")).toHaveValue("feed");
  await expect(inspector.getByTestId("connection-from")).toContainText("b.in");
  await expect(inspector.getByTestId("connection-to")).toContainText("a.out");

  await canvas.click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+z");
  await expect.poll(() => modelFile(page)).toBe(before);
});
