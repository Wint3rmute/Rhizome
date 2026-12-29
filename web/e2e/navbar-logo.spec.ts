import { expect, test } from "./fixtures";
import { createNewProject } from "./helpers";

// The navbar and sidebar of the routed app, in one walk: outside a project
// the brand is the logo mark and the "Rhizome" wordmark; inside one the
// wordmark gives way to the project name, the tab title names project and
// page, and the brand leads home. The mark's placement and theme colour are
// Navbar stories.

const HERO = /Model your system architecture and verify it\./;
const PALETTE = "command-palette";

test("the navbar and sidebar follow project boundaries", async ({ page }) => {
  // Leaving a project used to throw route_param_value_invalid: the workspace
  // links resolved `/projects/[namespace]/[project]/…` once more with the
  // project id already gone, and the page hung.
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const sidebar = page.getByRole("navigation", {
    name: "Application",
    exact: true,
  });
  const header = page.locator("header.app-navbar");
  const brand = page.getByRole("link", { name: "Rhizome", exact: true });
  const project = page.getByTestId("navbar-project");
  const tab = (name: string) => header.getByRole("link", { name, exact: true });
  const id = await createNewProject(page, "Navigation");

  // Inside a project the mark stays (and stays the way back), the wordmark
  // text goes, and the name sits right after the mark, ahead of the links.
  await expect(page.getByTestId("navbar-logo")).toBeVisible();
  await expect(brand).toHaveText("");
  await expect(project).toHaveText("Navigation");
  await expect(header.getByText("Rhizome", { exact: true })).toHaveCount(0);
  const logoBox = await page.getByTestId("navbar-logo").boundingBox();
  const projectBox = await project.boundingBox();
  const overviewBox = await tab("Overview").boundingBox();
  if (!logoBox || !projectBox || !overviewBox)
    throw new Error("navbar not laid out");
  expect(projectBox.x).toBeGreaterThanOrEqual(logoBox.x + logoBox.width);
  expect(projectBox.x - (logoBox.x + logoBox.width)).toBeLessThan(16);
  expect(projectBox.x + projectBox.width).toBeLessThanOrEqual(overviewBox.x);

  // The search button opens the palette once; Ctrl+K closes it.
  await page.getByRole("button", { name: "Open the go-to palette" }).click();
  await expect(page.getByTestId(PALETTE)).toBeVisible();
  await page.keyboard.press("Control+k");
  await expect(page.getByTestId(PALETTE)).toHaveCount(0);

  // The sidebar opens on request and stays open across project tabs, and the
  // tab title follows every page.
  await expect(sidebar).toBeHidden();
  await page.getByRole("button", { name: "Expand sidebar" }).click();
  await tab("Inventory").click();
  await expect(page).toHaveURL(/\/inventory/);
  await expect(page).toHaveTitle("Rhizome: Navigation - Inventory");
  await expect(sidebar).toBeVisible();
  await expect(sidebar).not.toContainText("Navigation");
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect(sidebar).toBeHidden();
  await tab("Modeling").click();
  await expect(page).toHaveTitle("Rhizome: Navigation - Modeling");
  await tab("Code").click();
  await expect(page).toHaveURL(/\/code$/);
  await expect(page).toHaveTitle("Rhizome: Navigation - Code");
  await header.getByRole("link", { name: "Navigation" }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${id}/overview$`));
  await expect(page).toHaveTitle("Rhizome: Navigation - Overview");

  // At tablet widths the links fold into a menu that still reaches
  // Connections.
  const viewport = page.viewportSize();
  const menu = header.getByRole("button", { name: "Toggle navigation menu" });
  await page.setViewportSize({ width: 1024, height: 768 });
  await menu.click();
  await tab("Connections").click();
  await expect(page.getByTestId("connections-pane-left")).toBeVisible();
  await page.setViewportSize({ width: 1279, height: 768 });
  await expect(menu).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 768 });
  await expect(menu).toBeHidden();
  await expect(tab("Connections")).toHaveAttribute("aria-current", "page");
  if (viewport) await page.setViewportSize(viewport);

  // The brand leads home, where the full lockup returns and the tab title
  // drops the project.
  await brand.click();
  await expect(page).toHaveURL(new URL("/", page.url()).href);
  await expect(page).toHaveTitle("Rhizome");
  await expect(
    page.getByRole("heading", { name: "Rhizome", exact: true }),
  ).toBeVisible();
  await expect(brand).toHaveText("Rhizome");
  await expect(project).toHaveCount(0);
  await expect(sidebar.getByRole("link", { name: "Home" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await sidebar.getByRole("link", { name: "Application settings" }).click();
  await expect(
    sidebar.getByRole("link", { name: "Application settings" }),
  ).toHaveAttribute("aria-current", "page");
  await expect(page).toHaveTitle("Rhizome: Application Settings");
  await expect(sidebar.getByText("Administration")).toHaveCount(0);
  await sidebar.getByRole("link", { name: "Home" }).click();

  // Resuming the project brings the name back, closes the sidebar, and the
  // search button still opens the palette exactly once.
  await page
    .getByRole("link", { name: /Continue working.*Navigation/ })
    .click();
  await expect(page).toHaveURL(new RegExp(`/projects/${id}/overview$`));
  await expect(project).toHaveText("Navigation");
  await expect(sidebar).toBeHidden();
  await expect(page.getByTestId(PALETTE)).toHaveCount(0);
  await page.getByRole("button", { name: "Open the go-to palette" }).click();
  await expect(page.getByTestId(PALETTE)).toBeVisible();
  await page.keyboard.press("Escape");

  // The brand also leads home from the projects list.
  await page.goto("/projects");
  await brand.click();
  await expect(page.getByText(HERO)).toBeVisible();
  expect(errors).toEqual([]);
});
