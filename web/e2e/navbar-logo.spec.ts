import { expect, test } from "./fixtures";
import { createNewProject } from "./helpers";

// Outside a project the navbar brand is the logo mark followed by the
// "Rhizome" wordmark; inside one the wordmark gives way to the project name.
// The mark's placement and theme colour are Navbar stories; what needs the
// routed app (leaving a project, the name next to the workspace links) is here.

test("the brand link leaves an open project for the projects list", async ({
  page,
}) => {
  // Leaving a project used to throw route_param_value_invalid: the workspace
  // links resolved `/projects/[namespace]/[project]/…` once more with the
  // project id already gone, and the page hung.
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await createNewProject(page, "Brand link");

  await page.getByRole("link", { name: "Rhizome", exact: true }).click();
  await expect(page).toHaveURL(/\/projects\/?$/);
  await expect(
    page.getByRole("heading", { name: "Projects", exact: true }),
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

  // Back on the projects list, the full lockup returns.
  await brand.click();
  await expect(page).toHaveURL(/\/projects\/?$/);
  await expect(brand).toHaveText("Rhizome");
  await expect(project).toHaveCount(0);
});
