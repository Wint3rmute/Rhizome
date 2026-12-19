import { expect, test } from "./fixtures";
import { createNewProject, openNewDiagram } from "./helpers";

// Outside a project the navbar brand is the logo mark followed by the
// "Rhizome" wordmark; inside one the wordmark gives way to the project name.
// The mark's placement and theme colour are Navbar stories; what needs the
// routed app (leaving a project, the name next to the workspace links) is here.

test("the brand link leaves an open project for home", async ({ page }) => {
  // Leaving a project used to throw route_param_value_invalid: the workspace
  // links resolved `/projects/[namespace]/[project]/…` once more with the
  // project id already gone, and the page hung.
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await createNewProject(page, "Brand link");

  await page.getByRole("link", { name: "Rhizome", exact: true }).click();
  await expect(page).toHaveURL(new URL("/", page.url()).href);
  await expect(
    page.getByRole("heading", { name: "Rhizome", exact: true }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});

test("inside a project the wordmark gives way to the project name", async ({
  page,
}) => {
  await createNewProject(page, "brand-swap");
  const header = page.locator("header.app-navbar");
  const brand = page.getByRole("link", { name: "Rhizome", exact: true });
  const project = page.getByTestId("navbar-project");

  // The mark stays (and stays the way back), the wordmark text goes.
  await expect(page.getByTestId("navbar-logo")).toBeVisible();
  await expect(brand).toHaveText("");
  await expect(project).toHaveText("brand-swap");
  await expect(header.getByText("Rhizome", { exact: true })).toHaveCount(0);

  // The name sits right after the mark and ahead of the workspace links.
  const logoBox = await page.getByTestId("navbar-logo").boundingBox();
  const projectBox = await project.boundingBox();
  const overviewBox = await header
    .getByRole("link", { name: "Overview", exact: true })
    .boundingBox();
  if (!logoBox || !projectBox || !overviewBox)
    throw new Error("navbar not laid out");
  expect(projectBox.x).toBeGreaterThanOrEqual(logoBox.x + logoBox.width);
  expect(projectBox.x - (logoBox.x + logoBox.width)).toBeLessThan(16);
  expect(projectBox.x + projectBox.width).toBeLessThanOrEqual(overviewBox.x);

  await header.getByRole("link", { name: "Code", exact: true }).click();
  await expect(page).toHaveURL(/\/code$/);
  await header.getByRole("link", { name: "brand-swap" }).click();
  await expect(page).toHaveURL(/\/brand-swap\/overview$/);

  // Back at home, the full lockup returns.
  await brand.click();
  await expect(page).toHaveURL(new URL("/", page.url()).href);
  await expect(brand).toHaveText("Rhizome");
  await expect(project).toHaveCount(0);
});

test("the sidebar follows project boundaries and stays open across project tabs", async ({
  page,
}) => {
  const sidebar = page.getByRole("navigation", {
    name: "Application",
    exact: true,
  });
  await createNewProject(page, "Navigation");
  await expect(sidebar).toBeHidden();
  await page.getByRole("button", { name: "Expand sidebar" }).click();
  await page
    .locator("header.app-navbar")
    .getByRole("link", { name: "Inventory" })
    .click();
  await expect(page).toHaveURL(/\/inventory/);
  await expect(sidebar).toBeVisible();
  await expect(page.getByTestId("navbar-project")).toHaveText("Navigation");
  await expect(sidebar).not.toContainText("Navigation");
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect(sidebar).toBeHidden();
  await page.getByRole("link", { name: "Rhizome", exact: true }).click();
  await expect(sidebar.getByRole("link", { name: "Home" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await sidebar.getByRole("link", { name: "Application settings" }).click();
  await expect(
    sidebar.getByRole("link", { name: "Application settings" }),
  ).toHaveAttribute("aria-current", "page");
  await expect(sidebar.getByText("Administration")).toHaveCount(0);
  await sidebar.getByRole("link", { name: "Home" }).click();
  await page
    .getByRole("link", { name: /Continue working.*Navigation/ })
    .click();
  await expect(page.getByTestId("navbar-project")).toHaveText("Navigation");
  await expect(sidebar).toBeHidden();
});

test("mobile navigation overlays the canvas without moving it", async ({
  page,
}) => {
  // Below lg the navbar uses its mobile menu, while Modeling remains available
  // above DesktopOnly's sm breakpoint.
  await page.setViewportSize({ width: 800, height: 800 });
  const canvas = await openNewDiagram(page, "Mobile navbar overlay");
  const toggle = page.getByRole("button", { name: "Toggle navigation menu" });
  await expect(toggle).toBeVisible();

  const before = await canvas.boundingBox();
  if (!before) throw new Error("canvas should be laid out");

  await toggle.click();
  const menu = page.locator("header.app-navbar > nav");
  await expect(menu).toBeVisible();

  const after = await canvas.boundingBox();
  const menuBox = await menu.boundingBox();
  if (!after || !menuBox) {
    throw new Error("menu and canvas should be laid out");
  }

  for (const key of ["x", "y", "width", "height"] as const) {
    expect(Math.abs(after[key] - before[key])).toBeLessThanOrEqual(1);
  }

  // The menu must actually cover the canvas, not merely leave its box unchanged.
  const left = Math.max(after.x, menuBox.x);
  const right = Math.min(after.x + after.width, menuBox.x + menuBox.width);
  const top = Math.max(after.y, menuBox.y);
  const bottom = Math.min(after.y + after.height, menuBox.y + menuBox.height);
  expect(right).toBeGreaterThan(left);
  expect(bottom).toBeGreaterThan(top);

  const menuCoversCanvas = await menu.evaluate(
    (element, point) => {
      const hit = document.elementFromPoint(point.x, point.y);
      return hit !== null && element.contains(hit);
    },
    { x: (left + right) / 2, y: (top + bottom) / 2 },
  );
  expect(menuCoversCanvas).toBe(true);
});
