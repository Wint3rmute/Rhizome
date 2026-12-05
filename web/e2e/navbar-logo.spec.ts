import { expect, test } from "@playwright/test";
import { createNewProject } from "./helpers";

// Outside a project the navbar brand is the logo mark followed by the
// "Rhizome" wordmark; inside one the wordmark gives way to the project name. The
// mark is a mask over currentColor, so what matters here is placement (left
// of the text, vertically aligned with it) and that it takes the text colour
// in both themes rather than staying black on a dark navbar.

test("navbar shows the logo left of the Rhizome text, aligned with it", async ({
  page,
}) => {
  await page.goto("/");
  const logo = page.getByTestId("navbar-logo");
  const brand = page.getByRole("link", { name: "Rhizome", exact: true });
  await expect(logo).toBeVisible();

  const logoBox = await logo.boundingBox();
  const brandBox = await brand.boundingBox();
  if (!logoBox || !brandBox) throw new Error("brand or logo not laid out");

  // Inside the brand link, ahead of the wordmark.
  expect(logoBox.x).toBeGreaterThanOrEqual(brandBox.x);
  const textBox = await brand.evaluate((el) => {
    const range = document.createRange();
    const text = [...el.childNodes].find(
      (n) =>
        n.nodeType === Node.TEXT_NODE && n.textContent?.trim() === "Rhizome",
    );
    if (!text) throw new Error("wordmark text node missing");
    range.selectNodeContents(text);
    const r = range.getBoundingClientRect();
    return { x: r.x, y: r.y, height: r.height };
  });
  expect(logoBox.x + logoBox.width).toBeLessThanOrEqual(textBox.x);

  // Vertically centred on the same line as the text.
  const logoMid = logoBox.y + logoBox.height / 2;
  const textMid = textBox.y + textBox.height / 2;
  expect(Math.abs(logoMid - textMid)).toBeLessThanOrEqual(2);
});

for (const theme of ["light", "dark"] as const) {
  test(`navbar logo follows the text colour in the ${theme} theme`, async ({
    page,
  }) => {
    await page.goto("/");
    await page.evaluate(
      (t) => document.documentElement.setAttribute("data-theme", t),
      theme,
    );
    const logo = page.getByTestId("navbar-logo");
    await expect(logo).toBeVisible();

    const colors = await page.evaluate(() => {
      const mark = document.querySelector('[data-testid="navbar-logo"]');
      const link = mark?.closest("a");
      if (!mark || !link) throw new Error("logo or brand link missing");
      return {
        mark: getComputedStyle(mark).backgroundColor,
        text: getComputedStyle(link).color,
        mask: getComputedStyle(mark).maskImage || "",
      };
    });
    expect(colors.mark).toBe(colors.text);
    expect(colors.mask).toContain("url(");
  });
}

test("the brand link leaves an open project for the projects list", async ({
  page,
}) => {
  // Leaving a project used to throw route_param_value_invalid: the
  // workspace links resolved `/projects/[id]/…` once more with the project
  // id already gone, and the page hung.
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await createNewProject(page, "Brand link");

  await page.getByRole("link", { name: "Rhizome", exact: true }).click();
  await expect(page).toHaveURL(/\/projects\/?$/);
  await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("inside a project the wordmark gives way to the project name", async ({
  page,
}) => {
  await createNewProject(page, "Brand swap");
  const header = page.locator("header.app-navbar");
  const brand = page.getByRole("link", { name: "Rhizome", exact: true });
  const project = page.getByTestId("navbar-project");

  // The mark stays (and stays the way back), the wordmark text goes.
  await expect(page.getByTestId("navbar-logo")).toBeVisible();
  await expect(brand).toHaveText("");
  await expect(project.getByRole("button").first()).toHaveText("Brand swap");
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
