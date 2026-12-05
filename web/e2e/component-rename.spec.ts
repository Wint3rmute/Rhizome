import { expect, type Page, test } from "@playwright/test";
import {
  createNewProject,
  replaceModel,
  seedView,
  storedFiles,
} from "./helpers";

// Renaming a placed component from the Node Inspector changes the key of that
// node and of every node below it (`home/p` -> `home/q`, `home/p/l` ->
// `home/q/l`). Every view keeps those nodes, the open one and the others, the
// filter's `components` list follows the new label, and one undo step puts it
// all back.
const MODEL = `component "box" {
  leaf = true
  port "x" {}
}

component "pair" {
  instance "l" { source = "box" }
}

system "home" {
  instance "p" { source = "pair" }
  instance "solo" { source = "box" }
}
`;

// A second view, not the one the canvas opens, that places both nodes.
const OTHER_VIEW = `view "other" {
  system = "home"

  filter {
    components = ["p", "solo"]
  }

  node "home/p" {
    x = 200
    y = 100
  }

  node "home/p/l" {
    x = 220
    y = 140

    port "x" {
      side = "left"
    }
  }
}
`;

/** The stored content of the first file whose path ends with `suffix`. */
async function fileEnding(page: Page, suffix: string): Promise<string> {
  const files = await storedFiles(page);
  const entry = Object.entries(files).find(([path]) => path.endsWith(suffix));
  return entry?.[1] ?? "";
}

test("renaming a placed component keeps its nodes in every view, with undo", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E component rename");
  await replaceModel(page, MODEL);
  await seedView(page, id, "other.hcl", OTHER_VIEW);
  await seedView(
    page,
    id,
    "main.hcl",
    'view "main" {\n  system = "home"\n\n  filter {\n    components = ["p"]\n  }\n}\n',
  );
  // Open `main.hcl`, so `other.hcl` is a view the canvas does not show.
  await page.goto(`/projects/${id}/modeling/main.hcl`);
  await expect(page.getByTestId("diagram-toolbar")).toBeVisible();

  const tree = page.getByTestId("modeling-pane-right");
  const canvas = page.getByTestId("diagram-canvas");
  for (const name of ["p", "l"]) {
    await tree
      .locator("li")
      .filter({ has: page.getByRole("button", { name, exact: true }) })
      .last()
      .getByRole("checkbox")
      .first()
      .check();
  }
  await expect
    .poll(() => fileEnding(page, "views/main.hcl"))
    .toContain('node "home/p/l"');

  await tree.getByRole("button", { name: "p", exact: true }).click();
  const name = page.getByLabel("Instance Name");
  await expect(name).toHaveValue("p");
  await name.fill("q");
  await name.press("Tab");

  // The open view keeps both nodes under their new keys...
  await expect(
    tree.getByRole("button", { name: "q", exact: true }),
  ).toBeVisible();
  await expect(canvas.getByText("q", { exact: true })).toBeVisible();
  await expect(canvas.getByText("l", { exact: true })).toBeVisible();
  await expect
    .poll(() => fileEnding(page, "views/main.hcl"))
    .toContain('node "home/q/l"');
  expect(await fileEnding(page, "views/main.hcl")).toMatch(
    /components\s+= \["q"\]/,
  );
  // ...and so does the view that is not open, with its layout and port spot.
  await expect
    .poll(() => fileEnding(page, "views/other.hcl"))
    .toContain('node "home/q/l"');
  const other = await fileEnding(page, "views/other.hcl");
  expect(other).toContain('node "home/q"');
  // Canonical output aligns the `=` signs.
  expect(other).toMatch(/x\s+= 220/);
  expect(other).toMatch(/side\s+= "left"/);
  expect(other).toMatch(/components\s+= \["q", "solo"\]/);
  expect(other).not.toContain("home/p");

  // One undo puts the model and the other view back.
  await canvas.click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+z");
  await expect(
    tree.getByRole("button", { name: "p", exact: true }),
  ).toBeVisible();
  await expect(canvas.getByText("l", { exact: true })).toBeVisible();
  await expect.poll(() => fileEnding(page, "views/other.hcl")).toBe(OTHER_VIEW);
  await expect
    .poll(() => fileEnding(page, "views/main.hcl"))
    .toMatch(/components\s+= \["p"\]/);
});
