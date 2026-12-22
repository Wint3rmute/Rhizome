import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page, type Request, test } from "./fixtures";
import {
  createNewProject,
  replaceModel,
  seedView,
  storedFiles,
} from "./helpers";

// One undo history per open project: an edit made on one page is undone from
// another, because moving between pages keeps the stack.
const MODEL = `component "box" {
  leaf = true
  port "x" {}
}

system "home" {
  instance "solo" { source = "box" }
}
`;

async function mainFile(page: Page): Promise<string> {
  const files = await storedFiles(page);
  const entry = Object.entries(files).find(([path]) =>
    path.endsWith("main.hcl"),
  );
  return entry?.[1] ?? "";
}

test("an Inventory rename is undone from Modeling", async ({ page }) => {
  const id = await createNewProject(page, "E2E shared undo");
  await replaceModel(page, MODEL);
  await seedView(page, id, "main.hcl", 'view "main" {\n  system = "home"\n}\n');

  await page.goto(`/projects/${id}/inventory/box`);
  const name = page.getByLabel("Definition name");
  await expect(name).toHaveValue("box");
  await name.fill("cube");
  await name.press("Enter");
  await page.getByTestId("rename-confirm").click();
  await expect(name).toHaveValue("cube");
  await expect.poll(() => mainFile(page)).toContain('component "cube"');

  // Client-side navigation: a reload would drop the in-memory history.
  await page.getByRole("link", { name: "Modeling" }).first().click();
  await expect(page.getByTestId("diagram-toolbar")).toBeVisible();

  await page.getByTestId("diagram-canvas").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+z");
  await expect.poll(() => mainFile(page)).toBe(MODEL);

  // Redo, from the page that did not make the edit, writes it again.
  await page.keyboard.press("Control+Shift+z");
  await expect.poll(() => mainFile(page)).toContain('component "cube"');
});

test("a redo pressed while the undo is still saving is not dropped", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E quick redo");
  await replaceModel(page, MODEL);
  await seedView(page, id, "main.hcl", 'view "main" {\n  system = "home"\n}\n');

  await page.goto(`/projects/${id}/inventory/box`);
  const name = page.getByLabel("Definition name");
  await expect(name).toHaveValue("box");
  await name.fill("cube");
  await name.press("Enter");
  await page.getByTestId("rename-confirm").click();
  await expect.poll(() => mainFile(page)).toContain('component "cube"');
  await page.getByRole("link", { name: "Modeling" }).first().click();
  await expect(page.getByTestId("diagram-toolbar")).toBeVisible();
  await page.getByTestId("diagram-canvas").click({ position: { x: 5, y: 5 } });

  // Hold the undo's save until the redo was pressed.
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/files", async (route) => {
    if (route.request().method() !== "GET") await held;
    await route.continue();
  });
  const isSave = (request: Request): boolean =>
    request.method() !== "GET" && request.url().endsWith("/files");
  const undo = page.waitForRequest(isSave);
  await page.keyboard.press("Control+z");
  await undo;
  const redo = page.waitForRequest(isSave);
  await page.keyboard.press("Control+Shift+z");
  release();
  await redo;
  await expect.poll(() => mainFile(page)).toContain('component "cube"');
});

test.describe("folder mode", () => {
  test.use({ serverMode: "folder" });

  test("undo leaves a change made elsewhere alone", async ({
    page,
    dataDir,
  }) => {
    const id = await createNewProject(page, "E2E remote undo");
    await replaceModel(page, MODEL);
    await seedView(
      page,
      id,
      "main.hcl",
      'view "main" {\n  system = "home"\n}\n',
    );

    await page.goto(`/projects/${id}/inventory/box`);
    const name = page.getByLabel("Definition name");
    await name.fill("cube");
    await name.press("Enter");
    await page.getByTestId("rename-confirm").click();
    await expect(name).toHaveValue("cube");
    await expect.poll(() => mainFile(page)).toContain('component "cube"');

    // Another program edits the file this tab just changed.
    const main = join(dataDir, id.split("/").pop() ?? "", "main.hcl");
    const theirs = `${await readFile(main, "utf8")}
component "theirs" {
  leaf = true
}
`;
    await writeFile(main, theirs);
    await expect(page.getByText("theirs").first()).toBeAttached();

    await page.getByRole("link", { name: "Modeling" }).first().click();
    await expect(page.getByTestId("diagram-toolbar")).toBeVisible();
    await page
      .getByTestId("diagram-canvas")
      .click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("Control+z");
    await expect(page.getByText(/Can't undo or redo/)).toBeVisible();
    expect(await readFile(main, "utf8")).toBe(theirs);
  });
});
