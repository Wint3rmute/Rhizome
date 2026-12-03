import { expect, test } from "@playwright/test";
import { createNewProject } from "./helpers";

// A diagnostic draws a glyph-margin icon on its line; clicking the icon
// jumps the cursor there, like following a `file:line` link.
test("a glyph icon jumps the editor to its line", async ({ page }) => {
  const id = await createNewProject(page, "E2E code glyphs");
  await page.goto(`/projects/${id}/code`);
  const editor = page.locator(".monaco-editor").first();
  await expect(editor).toBeVisible();

  // Break the file: an unknown attribute the compiler refuses.
  await editor.locator(".view-lines").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(
    'system "main" {\n  full_name = "Main system"\n  bogus = 1\n}\n',
  );

  // The compiler-reported line, read off the status bar so the test does
  // not hardcode where the parser points the diagnostic.
  await page
    .getByTestId("diagnostics-status-bar")
    .getByRole("button", { name: "Expand diagnostics" })
    .click();
  const label = (
    await page
      .getByTestId("diagnostics-panel")
      .getByRole("link", { name: /^\S+\.hcl:\d+$/ })
      .first()
      .textContent()
  )?.trim();
  const line = /^.+:(\d+)$/.exec(label ?? "")?.[1];
  if (!line) throw new Error(`no file:line in ${label}`);

  const glyph = editor.locator(".glyph-margin-widgets .codicon-error").first();
  await expect(glyph).toBeVisible();
  await glyph.click();
  await expect(editor.locator(".active-line-number")).toHaveText(line);
});
