import { expect, test } from "./fixtures";
import { createFromExample } from "./helpers";

// Explore was removed (proposal 0008): Flows takes its place in the navbar.
test("Flows takes Explore's place in the navbar", async ({ page }) => {
  const id = await createFromExample(page, /Quadcopter Drone/, "E2E navbar");
  await page.goto(`/projects/${id}/modeling/flight-controller.hcl`);
  await expect(page.getByTestId("diagram-canvas")).toBeVisible();

  const nav = page.locator('header[data-tour="navbar"]');
  await expect(
    nav.getByRole("link", { name: "Explore", exact: true }),
  ).toHaveCount(0);
  await page.locator('[data-tour="nav-flows"]').click();
  await expect(page).toHaveURL(
    new RegExp(`/projects/${id}/flows/mission-signal-check/play$`),
  );
  await expect(
    page
      .getByTestId("flow-list")
      .getByRole("link", { name: /Drone mission signal check/ }),
  ).toBeVisible();
});
