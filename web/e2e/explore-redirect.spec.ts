import { expect, test } from "./fixtures";
import { createFromExample } from "./helpers";

// Explore was removed (proposal 0008): its links open the same view in
// Modeling, and Flows takes its place in the navbar.
test("an old Explore link opens the view in Modeling", async ({ page }) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E explore redirect",
  );
  await page.goto(`/projects/${id}/explore?diagram=flight-controller.hcl`);
  await expect(page).toHaveURL(
    new RegExp(`/projects/${id}/modeling/flight-controller\\.hcl$`),
  );
  await expect(page.getByTestId("diagram-canvas")).toBeVisible();

  const nav = page.locator('header[data-tour="navbar"]');
  await expect(
    nav.getByRole("link", { name: "Explore", exact: true }),
  ).toHaveCount(0);
  await page.locator('[data-tour="nav-flows"]').click();
  await expect(page).toHaveURL(new RegExp(`/projects/${id}/flows$`));
  await expect(
    page
      .getByTestId("flow-list")
      .getByRole("link", { name: /Drone mission signal check/ }),
  ).toBeVisible();
});
