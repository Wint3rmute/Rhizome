import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { answerAppDialog, editProjectFiles } from "./helpers";
import { expect, test } from "./fixtures";

// `rhizome web --folder DIR` serves plain project directories: what is on
// disk shows up in the browser, and what the browser saves lands on disk.
// Deleting removes the directory, so there is no trash.
test.use({ serverMode: "folder" });

test("folder mode edits the project directories on disk", async ({
  page,
  dataDir,
}) => {
  await mkdir(join(dataDir, "drone", "views"), { recursive: true });
  await writeFile(
    join(dataDir, "drone", "main.hcl"),
    'system "quad" {\n  full_name = "Quad copter"\n}\n',
  );

  await page.goto("/projects");
  await expect(page.getByRole("button", { name: /^drone/ })).toBeVisible();
  await page.goto("/projects/local/drone/code");
  await expect(page.getByText("main.hcl").first()).toBeVisible();

  await editProjectFiles(page, "local/drone", (files) => {
    files.set("docs", null);
    files.set("docs/quad.md", "# Quad\n");
  });
  expect(
    await readFile(join(dataDir, "drone", "docs", "quad.md"), "utf8"),
  ).toBe("# Quad\n");

  await page.goto("/projects");
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByTestId("app-dialog")).toContainText("can't be undone");
  await answerAppDialog(page);
  await expect(page.getByRole("button", { name: "Rename" })).toHaveCount(0);
  await expect(page.getByTestId("trash")).toHaveCount(0);
});

test("mobile folder mode keeps application settings accessible without an account", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/projects");
  const expand = page.getByRole("button", { name: "Expand sidebar" });
  const sidebar = page.getByRole("navigation", { name: "Application" });
  await expand.click();
  await expect(sidebar).toBeVisible();
  await page.getByRole("button", { name: "Dismiss sidebar" }).click({
    position: { x: 360, y: 80 },
  });
  await expect(sidebar).toBeHidden();
  await expand.click();
  await page.keyboard.press("Escape");
  await expect(expand).toBeFocused();
  await expand.click();
  await page.getByRole("link", { name: "Application settings" }).click();
  await expect(page.getByTestId("application-settings-page")).toBeVisible();
  await expect(sidebar).toBeHidden();
});
