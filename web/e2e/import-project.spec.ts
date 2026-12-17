import { expect, test } from "./fixtures";
import { answerAppDialog, waitForStored } from "./helpers";
import { createZip } from "../src/vfs/zip";

// Importing a project zip creates a project under the caller's namespace and
// writes every file in one save. The archive's single top-level folder is
// stripped, matching the shape "Export project as zip" produces.
test("Import project from zip creates a project with its files", async ({
  page,
}) => {
  const zip = createZip([
    {
      path: "sae-import/main.hcl",
      content: 'project {\n  name = "SAE"\n}\n',
    },
    { path: "sae-import/docs/notes.md", content: "# Notes\n" },
  ]);

  await page.goto("/projects");
  const chooserPromise = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Import project" }).click();
  const chooser = await chooserPromise;
  await chooser.setFiles({
    name: "sae-import.zip",
    mimeType: "application/zip",
    buffer: Buffer.from(zip),
  });

  await answerAppDialog(page, "e2e-import");
  await expect(page).toHaveURL(/\/projects\/.+\/e2e-import\/overview/);

  const tour = page.locator(".tour-root").getByRole("dialog");
  if (await tour.isVisible()) {
    await tour.getByRole("button", { name: "Skip" }).click();
    await expect(tour).toBeHidden();
  }

  await waitForStored(
    page,
    (files) =>
      files["main.hcl"] === 'project {\n  name = "SAE"\n}\n' &&
      files["docs/notes.md"] === "# Notes\n",
  );
});
