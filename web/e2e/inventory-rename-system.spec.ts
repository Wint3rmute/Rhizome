import { expect, test } from "@playwright/test";
import {
  createNewProject,
  replaceModel,
  seedView,
  storedFiles,
} from "./helpers";

// Renaming a system from the Inventory header asks for confirmation first,
// then rewrites the system block and its absolute paths, re-binds and
// re-keys every view over it, navigates to the new label, and one undo step
// puts it all back.
const MODEL = `component "box" {
  leaf = true
  port "x" {}
  port "y" {}
}

system "home" {
  instance "a" { source = "box" }
  instance "b" { source = "box" }

  connection "link" {
    from = "/home/a/x"
    to = "/home/b/y"
  }
}

system "away" {
}
`;

const HOME_VIEW = `view "home" {
  system = "home"

  node "home/a" {
    x = 10
    y = 20
  }
}
`;

async function file(
  page: Parameters<typeof storedFiles>[0],
  path: string,
): Promise<string> {
  return (await storedFiles(page))[path] ?? "";
}

test("renaming a system from Inventory is confirmed, rewrites the model and views, with undo", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E inventory system rename");
  await replaceModel(page, MODEL);
  await seedView(page, id, "home.hcl", HOME_VIEW);
  // The new project's own view, re-bound so it does not dangle.
  await seedView(page, id, "main.hcl", 'view "main" {\n  system = "home"\n}\n');
  const modelBefore = await file(page, "main.hcl");

  await page.goto(`/projects/${id}/inventory/home`);
  const name = page.getByLabel("System name");
  await expect(name).toHaveValue("home");
  await expect(name).toBeEnabled();

  // A taken name shows inline and opens no confirmation.
  await name.fill("away");
  await name.press("Enter");
  await expect(
    page.getByTestId("inventory-definition-name-error"),
  ).toContainText("already exists");
  await expect(page.getByTestId("rename-system-modal")).toHaveCount(0);

  // A free name asks first, naming what follows; Cancel writes nothing.
  await name.fill("house");
  await name.press("Enter");
  const modal = page.getByTestId("rename-system-modal");
  await expect(modal).toBeVisible();
  await expect(page.getByTestId("rename-system-views")).toContainText(
    "views/home.hcl",
  );
  await expect(page.getByTestId("rename-system-components")).toContainText(
    "2 placed components",
  );
  await expect(page.getByTestId("rename-system-default-view")).toContainText(
    "views/house.hcl",
  );
  await modal.getByRole("button", { name: "Cancel" }).click();
  await expect(modal).toHaveCount(0);
  await expect(name).toHaveValue("home");
  expect(await file(page, "main.hcl")).toBe(modelBefore);

  // Confirming renames. The Enter that committed the field only opens the
  // dialog; Rename has focus, so a second Enter confirms.
  await name.fill("house");
  await name.press("Enter");
  const confirm = page.getByTestId("rename-system-confirm");
  await expect(confirm).toBeFocused();
  expect(await file(page, "main.hcl")).toBe(modelBefore);
  await page.keyboard.press("Enter");

  await expect(name).toHaveValue("house");
  await expect(page).toHaveURL(/\/inventory\/house/);
  await expect.poll(() => file(page, "main.hcl")).toContain('system "house"');
  const hcl = await file(page, "main.hcl");
  expect(hcl).not.toContain('system "home"');
  expect(hcl).toContain('"/house/a/x"');
  expect(hcl).not.toContain("/home/");

  // The view follows: bound to the new name, its node re-keyed.
  await expect
    .poll(() => file(page, "views/home.hcl"))
    .toMatch(/system\s*=\s*"house"/);
  // The file and its label keep their name, as the dialog said.
  const view = await file(page, "views/home.hcl");
  expect(view).toContain('view "home"');
  expect(view).toContain('node "house/a"');
  expect(view).not.toContain('"home/');

  // One undo puts the model, the view and the selection back.
  await page.keyboard.press("Control+z");
  await expect(name).toHaveValue("home");
  await expect(page).toHaveURL(/\/inventory\/home/);
  await expect.poll(() => file(page, "main.hcl")).toBe(modelBefore);
  await expect.poll(() => file(page, "views/home.hcl")).toBe(HOME_VIEW);
});
