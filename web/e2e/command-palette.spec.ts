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

test("Ctrl-K offers the commands and the files in one list", async ({
  page,
}) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E palette one list",
  );
  await gotoProject(page, id, "overview");

  await openPalette(page);
  const palette = page.getByTestId(PALETTE);
  await expect(palette).toBeVisible();
  await expect(palette.getByTestId("command-palette-input")).toBeFocused();

  // One search box, both kinds of row — no chord to choose between.
  await expect(
    palette.getByRole("option", { name: /go to inventory/i }),
  ).toBeVisible();
  await expect(options(page, /^\s*main\.hcl/)).toHaveCount(1);
  await expect(options(page, "views/quadcopter.hcl")).toHaveCount(1);
  // Both groups are drawn, so the list reads as "both of these" rather
  // than as one list that happens to contain some files.
  await expect(section(page, "Navigate")).toBeVisible();
  await expect(section(page, "Files")).toBeVisible();
  // And the entities section is not: this is not the inventory page.
  await expect(section(page, "Inventory")).not.toBeVisible();
});

test("Inventory offers the pages and the definitions, and opens one", async ({
  page,
}) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E palette inventory",
  );
  await gotoProject(page, id, "inventory");
  // Gate on the browser panel: the page is settled once it is visible.
  await expect(page.getByTestId("inventory-pane-left")).toBeVisible();

  await openPalette(page);
  const palette = page.getByTestId(PALETTE);
  // Two sections, not three: the pages and the definitions. The page is
  // about entities, and a file row would be a third thing to search that
  // lands the user on some other page entirely.
  await expect(section(page, "Navigate")).toBeVisible();
  await expect(section(page, "Inventory")).toBeVisible();
  await expect(section(page, "Files")).not.toBeVisible();
  // So no file is on offer there — not the system model, not the views, not
  // the docs. They are all still one chord away on the pages that are about
  // them.
  await expect(options(page, /^\s*main\.hcl/)).toHaveCount(0);
  await expect(options(page, "views/")).toHaveCount(0);
  await expect(options(page, "docs/")).toHaveCount(0);

  // Searching by a definition's full name finds it — that text is not in
  // the label, only searchable, and drawn as the row's subtitle. The drone
  // example calls it "BMP390 barometric pressure sensor".
  await page.keyboard.type("barometric pressure");
  const row = palette.getByRole("option", {
    name: /^go to component barometer\b/i,
  });
  await expect(row).toBeVisible();
  await page.keyboard.press("Enter");

  // Choosing one lands on that entity in Inventory, addressed by its label.
  await expect(page).toHaveURL(`/projects/${id}/inventory/barometer`);
  await expect(page.getByTestId(PALETTE)).toHaveCount(0);
});

test("Inventory offers Go to system rows, and one opens the system", async ({
  page,
}) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E palette inventory systems",
  );
  await gotoProject(page, id, "inventory");

  await openPalette(page);
  const palette = page.getByTestId(PALETTE);
  // The drone example declares several systems alongside its definitions.
  const row = palette.getByRole("option", {
    name: /^go to system quadcopter\b/i,
  });
  await expect(row).toBeVisible();
  await row.click();

  // Choosing one lands on that system in Inventory — addressed by its
  // label, with the Systems tab holding the open row.
  await expect(page).toHaveURL(`/projects/${id}/inventory/quadcopter`);
  await expect(page.getByRole("tab", { name: "Systems" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});

test("Connections offers the connections, and opens the one searched for", async ({
  page,
}) => {
  const id = await createFromExample(
    page,
    /homelab/i,
    "E2E palette connections",
  );
  await gotoProject(page, id, "connections/photos/");
  const heading = page
    .getByTestId("connection-breakdown")
    .getByRole("heading", { level: 1 });
  await expect(heading).toContainText("photos");

  await openPalette(page);
  await expect(section(page, "Navigate")).toBeVisible();
  await expect(section(page, "Connections")).toBeVisible();
  await expect(section(page, "Files")).not.toBeVisible();
  await expect(options(page, /^\s*main\.hcl/)).toHaveCount(0);

  await page.keyboard.type("vpn-network");
  await expect(options(page, "Go to connection vpn-network")).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.keyboard.press("Enter");

  await expect(page).toHaveURL(`/projects/${id}/connections/vpn-network/`);
  await expect(page.getByTestId(PALETTE)).toHaveCount(0);
  await expect(heading).toContainText("vpn-network");
  await expect(
    page.getByTestId("connections-pane-left").locator('[aria-current="page"]'),
  ).toContainText("vpn-network");
});

test("choosing a file opens it in the editor", async ({ page }) => {
  const id = await createNewProject(page, "E2E palette file");
  await gotoProject(page, id, "overview");

  await openPalette(page);
  await page.keyboard.type("main");
  await page.keyboard.press("Enter");

  // A file is addressed by its project-relative path, which is what the code
  // page reads off `?file=`.
  await expect(page).toHaveURL(`/projects/${id}/code?file=main.hcl`);
  await expect(page.getByTestId(PALETTE)).toHaveCount(0);
});

test("choosing a view opens the canvas, not the text", async ({ page }) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E palette view",
  );
  await gotoProject(page, id, "overview");

  await openPalette(page);
  await page.keyboard.type("power");
  // The view is found by its project path, the same as any other file.
  await expect(options(page, "power-paths.hcl")).toHaveCount(1);
  // The matched letters are drawn as <mark>, which is the point of the
  // search while typing.
  await expect(page.getByTestId(PALETTE).locator("mark").first()).toHaveText(
    "power",
  );
  await page.keyboard.press("Enter");

  // But it opens where a diagram belongs, addressed by its path within
  // views/ — exactly what the modeling route's rest param takes.
  await expect(page).toHaveURL(`/projects/${id}/modeling/power-paths.hcl`);
  await expect(page.getByTestId("diagram-canvas")).toBeVisible();
});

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

test("choosing a view from the code page opens it in the editor", async ({
  page,
}) => {
  // On the Code page every file is text: a view opens in the editor, not on
  // the canvas, and the page does not navigate away to Modeling.
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E palette code view",
  );
  await gotoProject(page, id, "code");

  await openPalette(page);
  await page.keyboard.type("power-paths");
  await page.keyboard.press("Enter");

  await expect(page).toHaveURL(
    `/projects/${id}/code?file=views%2Fpower-paths.hcl`,
  );
  await expect(page.getByTestId("editor-path")).toContainText(
    "views/power-paths.hcl",
  );
  await expect(page.getByTestId("diagram-canvas")).toHaveCount(0);
});

test("choosing a command switches page", async ({ page }) => {
  const id = await createNewProject(page, "E2E palette command");
  await gotoProject(page, id, "overview");

  await openPalette(page);
  const palette = page.getByTestId(PALETTE);
  await expect(palette).toBeVisible();

  await page.keyboard.type("inventory");
  await page.keyboard.press("Enter");
  // Inventory opens its first entity (the new project's only system) and
  // names it in the address bar, so the bare path is only a passing state.
  await expect(page).toHaveURL(`/projects/${id}/inventory/main`);
  // Selecting a row closes the palette — otherwise it would still be up on
  // the page it just navigated to.
  await expect(palette).toHaveCount(0);
});

test("Ctrl-Shift-K does not open a palette", async ({ page }) => {
  const id = await createNewProject(page, "E2E palette shift");
  await gotoProject(page, id, "overview");
  // There is one palette now, so nothing else may claim a second chord:
  // Ctrl-Shift-K is left to the browser.
  await page.keyboard.press("Control+Shift+k");
  await expect(page.getByTestId(PALETTE)).toHaveCount(0);
  await openPalette(page);
  await expect(page.getByTestId(PALETTE)).toBeVisible();
});

test("Escape closes the palette and leaves the page as it was", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E palette escape");
  await gotoProject(page, id, "code");
  const url = page.url();

  await openPalette(page);
  await expect(page.getByTestId(PALETTE)).toBeVisible();
  await page.keyboard.type("main");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId(PALETTE)).toHaveCount(0);
  expect(page.url()).toBe(url);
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

// The root palette (see command-palette-projects.spec.ts) answers Ctrl-K here,
// but only with projects and creation; the chord's other variants stay inert.
test("no project open means no project palette", async ({ page }) => {
  await page.goto("/");
  await expect(
    page.getByRole("link", { name: "Rhizome", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Control+Shift+k");
  await expect(page.getByTestId(PALETTE)).toHaveCount(0);
});

test("opening the palette does not move the browser's own colour", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E palette chrome");
  await gotoProject(page, id, "code");
  await expect(page.locator(".monaco-editor")).toBeVisible();

  // The browser paints its toolbar from `<meta name="theme-color">`. Without
  // one it infers the colour from painted content and re-infers on every
  // repaint, so opening a full-viewport dialog visibly shifts it. Asserted
  // through <html>'s reported background, which is what that inference moves.
  const themeColor = await page.evaluate(() =>
    document.querySelector('meta[name="theme-color"]')?.getAttribute("content"),
  );
  expect(themeColor, "theme-color meta is present").toMatch(/^#[0-9A-F]{6}$/i);

  const rootBackground = () =>
    page.evaluate(
      () => getComputedStyle(document.documentElement).backgroundColor,
    );

  const closed = await rootBackground();
  await openPalette(page);
  await expect(page.getByTestId(PALETTE)).toBeVisible();
  await page.waitForTimeout(500);
  const open = await rootBackground();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId(PALETTE)).toHaveCount(0);

  expect(open, "root background must not repaint on open").toBe(closed);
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

test("choosing cycle theme steps through light, dark, netrunner and notifies", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E palette theme");
  await gotoProject(page, id, "overview");

  const appliedTheme = () =>
    page.evaluate(() => document.documentElement.dataset.theme ?? null);
  const storedTheme = () => page.evaluate(() => localStorage.getItem("THEME"));

  const start = await appliedTheme();

  const cycleOnce = async () => {
    await openPalette(page);
    const palette = page.getByTestId(PALETTE);
    await expect(palette).toBeVisible();

    await page.keyboard.type("theme");
    await expect(options(page, "Cycle theme")).toHaveCount(1);
    // The mode synonym rides in the hint, not the label.
    await page.getByTestId("command-palette-input").fill("dark");
    await expect(options(page, "Cycle theme")).toHaveCount(1);
    await page.keyboard.press("Enter");

    await expect(palette).toHaveCount(0);
  };

  const nextAfter = (theme: string | null) =>
    theme === "light" ? "dark" : theme === "dark" ? "netrunner" : "light";

  // Step through the full cycle back to the start, checking the toast each time.
  let expected = nextAfter(start);
  for (let i = 0; i < 3; i++) {
    await cycleOnce();
    await expect.poll(appliedTheme).toBe(expected);
    await expect.poll(storedTheme).toBe(expected);
    await expect(page.getByText(`Changed theme to ${expected}`)).toBeVisible();
    expected = nextAfter(expected);
  }

  await page.reload();
  await gotoProject(page, id, "overview");
  await expect.poll(appliedTheme).toBe(start);
  await expect.poll(storedTheme).toBe(start);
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
