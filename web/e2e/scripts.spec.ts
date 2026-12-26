import { expect, test, type Locator, type Page } from "./fixtures";
import { answerAppDialog, createFromExample } from "./helpers";

// A project's scripts run from the Code page, in the browser; what they came to
// shows below the editor.

const outputPanel = (page: Page): Locator =>
  page.getByRole("region", { name: "Script output" });

const run = (page: Page): Promise<void> =>
  page.getByRole("button", { name: "Run", exact: true }).click();

test("a script checks the model, and its findings lead to their lines", async ({
  page,
}) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E script check",
  );
  await page.goto(`/projects/${id}/code?file=scripts/check-power.js`);
  await run(page);

  const output = outputPanel(page);
  await expect(output.getByText("Passed")).toBeVisible();
  await expect(output.getByText("9 warnings")).toBeVisible();
  await expect(output.getByLabel("Log")).toHaveText("Checked 28 parts");

  // The output stays while the findings are looked at.
  const finding = output
    .getByRole("listitem")
    .filter({ hasText: "camera has no power input" });
  const link = finding.getByRole("link", { name: /^main\.hcl:\d+$/ });
  const line = (await link.textContent())?.trim().split(":")[1] ?? "";
  await link.click();
  await expect(page.getByTestId("editor-path")).toHaveText("main.hcl");
  await expect(
    page.locator(".monaco-editor .active-line-number").first(),
  ).toHaveText(line);
  await expect(finding).toBeVisible();

  await output.getByRole("button", { name: "Close output" }).click();
  await expect(output).toBeHidden();
});

test("a script generates files to look at and download", async ({ page }) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E script files",
  );
  await page.goto(`/projects/${id}/code?file=scripts/interface-table.js`);
  await run(page);

  const file = outputPanel(page)
    .getByTestId("script-file")
    .filter({ hasText: "interfaces.md" });
  await file.locator("summary").click();
  await expect(file.locator("pre")).toContainText(
    "| mission/drone/power-main |",
  );
  const download = page.waitForEvent("download");
  await file.getByRole("button", { name: "Download" }).click();
  expect((await download).suggestedFilename()).toBe("interfaces.md");
});

test("a new script runs as it is in the editor", async ({ page }) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E script edit",
  );
  await page.goto(`/projects/${id}/code?file=scripts/check-power.js`);
  const folder = page
    .getByTestId("code-pane-left")
    .getByRole("button", { name: "scripts", exact: true })
    .locator("xpath=..");
  await folder.hover();
  await folder.getByTitle("New file").click();
  await answerAppDialog(page, "mine.js");
  await expect(page.getByTestId("editor-path")).toHaveText("scripts/mine.js");

  await run(page);
  const output = outputPanel(page);
  await expect(output.getByLabel("Log")).toContainText("mission/drone");

  await page.locator(".monaco-editor .view-lines").first().click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(
    'console.log(project.name);\nthrow new Error("too heavy");\n',
  );
  await run(page);
  await expect(output.getByText("Failed")).toBeVisible();
  await expect(output.getByLabel("Problems")).toContainText(
    /scripts\/mine\.js:2\s*Error\s*too heavy/,
  );
  await expect(output.getByLabel("Log")).toHaveText("drone-system");
});

test("scripts share code, which the editor knows", async ({ page }) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E script import",
  );
  await page.goto(`/projects/${id}/code?file=scripts/lib/table.js`);
  const runButton = page.getByRole("button", { name: "Run", exact: true });
  const text = page.locator(".monaco-editor .view-lines").first();
  await expect(text).toContainText("export function csv");
  await expect(runButton).toBeHidden();

  // An edit of the shared file is there for the script right away.
  await text.click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText("export const answer = 42;\n");
  await page
    .getByTestId("code-pane-left")
    .getByRole("button", { name: /^check-power/ })
    .click();
  await expect(text).toContainText("Every electronic part");
  await text.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(
    'import * as table from "./lib/table.js";\nconsole.log(table.answer);\ntable.',
  );
  await page.keyboard.press("Control+Space");
  await expect(
    page.locator(".suggest-widget").getByRole("option", { name: /^markdown/ }),
  ).toBeVisible();
  await page.keyboard.insertText("csv([]);\n");
  await runButton.click();
  await expect(outputPanel(page).getByLabel("Log")).toHaveText("42");
  await expect(page.locator(".squiggly-error")).toHaveCount(0);
});

test("Ctrl+Enter and Cmd+Enter in the editor run the open script", async ({
  page,
}) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E script shortcut",
  );
  await page.goto(`/projects/${id}/code?file=scripts/check-power.js`);
  const text = page.locator(".monaco-editor .view-lines").first();
  const lines = text.locator(".view-line");
  const log = outputPanel(page).getByLabel("Log");
  await text.click();
  for (const [key, code, printed] of [
    ["Control+Enter", "console.log(6 * 7);", "42"],
    ["Meta+Enter", "console.log(6 * 8);", "48"],
  ] as const) {
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.insertText(code);
    await page.keyboard.press(key);
    await expect(log).toHaveText(printed);
    await expect(lines).toHaveCount(1);
  }
});

test("a script that takes too long can be stopped", async ({ page }) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E script stop",
  );
  await page.goto(`/projects/${id}/code?file=scripts/check-power.js`);
  await page.locator(".monaco-editor .view-lines").first().click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(
    'for (;;) "x".repeat(200000).toUpperCase().length;\n',
  );
  await run(page);
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(outputPanel(page)).toContainText("You stopped the script.");
  await expect(
    page.getByRole("button", { name: "Run", exact: true }),
  ).toBeVisible();
});
