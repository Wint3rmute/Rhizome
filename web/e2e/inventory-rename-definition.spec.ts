import { expect, type Page, test } from "@playwright/test";
import {
  createNewProject,
  replaceModel,
  seedView,
  storedFiles,
} from "./helpers";

// Renaming a definition from the Inventory header asks for confirmation,
// then rewrites every `source` that names it, re-keys bare definition nodes
// in every view, moves
// `docs/<label>.md` alongside, navigates to the new label, and one undo
// step puts it all back.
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

// A second view, not the one the preview shows, placing a bare definition
// node plus an instance node.
const OTHER_VIEW = `view "other" {
  system = "home"

  node "box" {
    x = 10
    y = 20
  }

  node "home/p" {
    x = 30
    y = 40
  }
}
`;

async function fileEnding(page: Page, suffix: string): Promise<string> {
  const files = await storedFiles(page);
  const entry = Object.entries(files).find(([path]) => path.endsWith(suffix));
  return entry?.[1] ?? "";
}

async function seedDocs(
  page: Page,
  projectId: string,
  name: string,
  content: string,
): Promise<void> {
  await page.evaluate(
    ({ projectId, name, content }) => {
      const key = "rhizome:vfs:v1";
      const raw = window.localStorage.getItem(key);
      if (raw === null) throw new Error("no VFS in localStorage");
      const blob = JSON.parse(raw) as {
        nodes: Record<string, unknown>[];
      };
      let docs = blob.nodes.find(
        (n) =>
          n.projectId === projectId &&
          n.kind === "directory" &&
          n.parentId === null &&
          n.name === "docs",
      );
      if (docs === undefined) {
        docs = {
          id: `${projectId}-e2e-docs`,
          projectId,
          parentId: null,
          name: "docs",
          kind: "directory",
        };
        blob.nodes.push(docs);
      }
      blob.nodes.push({
        id: `${projectId}-e2e-docs-${name}`,
        projectId,
        parentId: docs.id,
        name,
        kind: "file",
        content,
        revision: 0,
        updatedAt: new Date().toISOString(),
      });
      window.localStorage.setItem(key, JSON.stringify(blob));
    },
    { projectId, name, content },
  );
}

test("renaming a definition from Inventory rewrites sources, views and docs, with undo", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E inventory rename");
  await replaceModel(page, MODEL);
  await seedView(page, id, "other.hcl", OTHER_VIEW);
  await seedView(page, id, "main.hcl", 'view "main" {\n  system = "home"\n}\n');
  await seedDocs(page, id, "box.md", "# Box\n\nA box.\n");

  await page.goto(`/projects/${id}/inventory/box`);
  const name = page.getByLabel("Definition name");
  await expect(name).toHaveValue("box");

  // Validation first: a taken name shows inline and writes nothing.
  await name.fill("pair");
  await name.press("Enter");
  await expect(
    page.getByTestId("inventory-definition-name-error"),
  ).toContainText("already exists");
  await expect
    .poll(() => fileEnding(page, "main.hcl"))
    .toContain('component "box"');

  // Escape puts the current name back.
  await name.fill("draft");
  await name.press("Escape");
  await expect(name).toHaveValue("box");

  // A free name commits.
  // A free name asks first, listing the placements; Cancel writes nothing.
  await name.fill("cube");
  await name.press("Enter");
  const modal = page.getByTestId("rename-confirm-modal");
  await expect(modal).toBeVisible();
  await expect(page.getByTestId("rename-definition-placements")).toContainText(
    "home/solo",
  );
  await expect(page.getByTestId("rename-docs")).toContainText("docs/cube.md");
  await modal.getByRole("button", { name: "Cancel" }).click();
  await expect(modal).toHaveCount(0);
  await expect(name).toHaveValue("box");
  expect(await fileEnding(page, "main.hcl")).toBe(MODEL);

  // Rename has focus, so a second Enter confirms.
  await name.fill("cube");
  await name.press("Enter");
  await expect(page.getByTestId("rename-confirm")).toBeFocused();
  await page.keyboard.press("Enter");

  // The header and the URL follow the rename.
  await expect(name).toHaveValue("cube");
  await expect(page).toHaveURL(new RegExp(`/inventory/cube`));

  // Every `source` follows the definition...
  await expect
    .poll(() => fileEnding(page, "main.hcl"))
    .toContain('component "cube"');
  const hcl = await fileEnding(page, "main.hcl");
  expect(hcl).toContain('source = "cube"');
  expect(hcl).not.toContain('component "box"');
  expect(hcl).not.toContain('source = "box"');

  // ...and so does the bare node in the view that is not open.
  await expect
    .poll(() => fileEnding(page, "views/other.hcl"))
    .toContain('node "cube"');
  const other = await fileEnding(page, "views/other.hcl");
  expect(other).toContain('node "home/p"');
  expect(other).not.toContain('"box"');

  // The docs file moved alongside.
  const filesAfterRename = await storedFiles(page);
  expect(filesAfterRename["docs/cube.md"]).toContain("# Box");
  expect(filesAfterRename["docs/box.md"]).toBeUndefined();

  // One undo puts the model, the other view, the docs and the selection back.
  await page.keyboard.press("Control+z");
  await expect(name).toHaveValue("box");
  await expect(page).toHaveURL(new RegExp(`/inventory/box`));
  await expect.poll(() => fileEnding(page, "main.hcl")).toBe(MODEL);
  await expect.poll(() => fileEnding(page, "views/other.hcl")).toBe(OTHER_VIEW);
  const filesAfterUndo = await storedFiles(page);
  expect(filesAfterUndo["docs/box.md"]).toContain("# Box");
  expect(filesAfterUndo["docs/cube.md"]).toBeUndefined();
});
