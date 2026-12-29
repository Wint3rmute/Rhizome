import { expect, type Page, test } from "./fixtures";
import { createFromExample, createNewProject } from "./helpers";

// The palette, driven the way a person drives it: the chord, a search, and
// Enter. What it promises is about a live project — which files and views
// exist, and where choosing one lands — so nothing here is asserted against
// fixtures, only against a project this spec opened.

const PALETTE = "command-palette";

// The navbar can appear before the project has loaded. The status bar
// mounts alongside ProjectPalette, once the project model is available.
async function gotoProject(
  page: Page,
  id: string,
  path: string,
): Promise<void> {
  await page.goto(`/projects/${id}/${path}`);
  await expect(page.getByRole("link", { name: "Overview" })).toBeVisible();
  await expect(page.getByTestId("diagnostics-status-bar")).toBeVisible();
}

/** Opens the palette once the page's shortcut is live and its rows loaded. */
async function openPalette(page: Page): Promise<void> {
  const palette = page.getByTestId(PALETTE);
  await expect(async () => {
    if (!(await palette.isVisible())) await page.keyboard.press("Control+k");
    await expect(
      palette.getByTestId("command-palette-option").first(),
    ).toBeVisible({ timeout: 1000 });
  }).toPass();
}

function options(page: Page, text: string | RegExp) {
  return page
    .getByTestId(PALETTE)
    .getByTestId("command-palette-option")
    .filter({ hasText: text });
}

// A section heading. Exact, and scoped to the palette: "Views" is also the
// start of every `views/*.hcl` row, and "Inventory" is also inside the
// "Go to Inventory" command — a substring match finds six of the wrong ones.
function section(page: Page, name: string) {
  return page.getByTestId(PALETTE).getByText(name, { exact: true });
}

test("choosing a file from the code page switches the open editor", async ({
  page,
}) => {
  // The reported failure: the Code page is already mounted, so a palette
  // navigation that only changes `?file=` used to leave the old file open.
  const id = await createFromExample(
    page,
    /Software House/,
    "E2E palette code switch",
  );
  await gotoProject(page, id, "code");
  const heading = page.getByTestId("editor-path");

  await openPalette(page);
  await page.keyboard.type("platform-team.md");
  await page.keyboard.press("Enter");

  await expect(page).toHaveURL(
    `/projects/${id}/code?file=docs%2Fplatform-team.md`,
  );
  await expect(heading).toContainText("docs/platform-team.md");
});

test("the chord opens the palette over the HCL editor too", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E palette editor");
  await gotoProject(page, id, "code");
  await expect(page.locator(".monaco-editor")).toBeVisible();
  await page.locator(".monaco-editor").click();

  // Monaco reserves Ctrl-K for its own chorded commands, so this only
  // works because the palette takes the chord on the capture phase.
  // Afterwards the editor must not open its own picker over the top.
  await openPalette(page);
  await expect(page.getByTestId(PALETTE)).toBeVisible();
  await expect(page.getByTestId("command-palette-input")).toBeFocused();
  await expect(page.locator(".quick-input-widget")).toHaveCount(0);
});

test("the navbar opens the palette only once, even after resuming the project", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E palette button");
  await expect(page.getByRole("link", { name: "Overview" })).toBeVisible();
  await page.getByRole("button", { name: "Open the go-to palette" }).click();
  await expect(page.getByTestId(PALETTE)).toBeVisible();
  await page.keyboard.press("Control+k");
  await expect(page.getByTestId(PALETTE)).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/projects/${id}/`));

  await page.getByRole("link", { name: "Rhizome", exact: true }).click();
  await page.getByRole("link", { name: /Continue working/ }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${id}/overview$`));
  await expect(page.getByTestId("navbar-project")).toHaveText(
    "E2E palette button",
  );
  await expect(page.getByTestId(PALETTE)).toHaveCount(0);

  await page.getByRole("button", { name: "Open the go-to palette" }).click();
  await expect(page.getByTestId(PALETTE)).toBeVisible();
});

test("the palette distinguishes application and project settings", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E palette settings");
  await gotoProject(page, id, "overview");

  await openPalette(page);
  const palette = page.getByTestId(PALETTE);
  await expect(palette).toBeVisible();

  await page.keyboard.type("settings");
  await expect(options(page, "Go to project settings")).toHaveCount(1);
  await options(page, "Open Application Settings").click();
  await expect(palette).toHaveCount(0);
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByTestId("application-settings-page")).toBeVisible();
  await page.getByRole("button", { name: "Start the guided tour" }).click();
  await expect(page.locator(".tour-root").getByRole("dialog")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/projects/${id}/overview$`));
});

test("choosing toggle diagnostics expands and collapses the panel, never hiding the bar", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E palette diagnostics");
  await gotoProject(page, id, "overview");

  const bar = page.getByTestId("diagnostics-status-bar");
  const panel = page.getByTestId("diagnostics-panel");
  await expect(bar).toBeVisible();
  await expect(panel).toHaveCount(0);

  const toggleOnce = async () => {
    await openPalette(page);
    const palette = page.getByTestId(PALETTE);
    await expect(palette).toBeVisible();
    await page.keyboard.type("toggle diagnostics");
    await expect(options(page, "Toggle diagnostics")).toHaveCount(1);
    await page.keyboard.press("Enter");
    await expect(palette).toHaveCount(0);
  };

  await toggleOnce();
  await expect(panel).toBeVisible();
  await expect(bar).toBeVisible();

  // The panel's open state is the same one a click on the bar sets, so it
  // survives a reload like a click-opened panel does.
  await page.reload();
  await gotoProject(page, id, "code");
  await expect(panel).toBeVisible();

  await toggleOnce();
  await expect(panel).toHaveCount(0);
  await expect(bar).toBeVisible();
});
