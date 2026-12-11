import { expect, test } from "./fixtures";
import { createNewProject, replaceModel, seedView } from "./helpers";

// A connection's label is part of its click target: clicking the label pill
// selects the connection, like clicking its line, so a connection can be
// focused without aiming at the thin line.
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

test("clicking a connection's label selects the connection", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E connection label click");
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

  const inspector = page.getByTestId("connection-inspector");
  await expect(inspector).toHaveCount(0);

  // No `force`: Playwright only clicks once the label itself is the
  // element under the pointer at its centre.
  await canvas
    .getByTestId("diagram-edge")
    .filter({ hasText: "feed" })
    .getByTestId("diagram-connection-label")
    .click();

  await expect(inspector.getByLabel("Connection name")).toHaveValue("feed");
});
