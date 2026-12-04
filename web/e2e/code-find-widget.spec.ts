import { expect, test } from "@playwright/test";
import { createNewProject } from "./helpers";

// Monaco's find widget gives its "show replace" chevron the class `toggle`,
// which is also daisyUI's switch. The switch's `::before` thumb used to paint a
// solid block over the codicon glyph.
test("the find widget's replace chevron is not styled as a daisyUI switch", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E find widget");
  await page.goto(`/projects/${id}/code`);
  const editor = page.locator(".monaco-editor").first();
  await expect(editor).toBeVisible();
  await editor.locator(".view-lines").click();
  await page.keyboard.press("ControlOrMeta+f");

  const chevron = editor.locator(".find-widget .button.toggle");
  await expect(chevron).toBeVisible();
  const thumb = await chevron.evaluate((el) => {
    const style = getComputedStyle(el, "::before");
    return { background: style.backgroundColor, width: style.width };
  });
  expect(thumb.background).toBe("rgba(0, 0, 0, 0)");
  expect(parseFloat(thumb.width)).toBeLessThan(18);
});
