import { expect, test } from "@playwright/test";
import { createFromExample } from "./helpers";

// Interfaces: a component's outward-facing ports as a table, narrowed and
// re-rooted from one scope bar, with the state carried by the address.
test("interfaces lists the boundary, filters it and keeps the state in the URL", async ({
  page,
}) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E interfaces",
  );
  await page.goto(`/projects/${id}/interfaces`);

  // Opens on a placed component that has outward-facing ports.
  const rows = page.getByTestId("interface-row");
  await expect(rows.first()).toBeVisible();
  const total = await rows.count();
  expect(total).toBeGreaterThan(1);
  await expect(page.getByTestId("scope-chip")).toContainText(
    "flight-controller",
  );

  // A filter typed in the scope bar narrows the table and joins the address.
  const bar = page.getByRole("combobox", { name: "Scope and filters" });
  await bar.fill("tag:rf");
  await bar.press("Enter");
  await expect(page.getByTestId("filter-chip")).toHaveText(/tag:rf/);
  await expect(rows).toHaveCount(1);
  await expect(page).toHaveURL(/f=tag%3Arf/);

  // Reloading the address restores the same view.
  await page.reload();
  await expect(rows).toHaveCount(1);
  await expect(page.getByTestId("filter-chip")).toHaveText(/tag:rf/);

  // Removing the chip brings the other interfaces back.
  await page.getByRole("button", { name: "Remove filter tag:rf" }).click();
  await expect(rows).toHaveCount(total);

  // A row opens in place, without leaving the page.
  const url = page.url();
  await rows.first().getByRole("button").click();
  await expect(page.getByTestId("interface-detail")).toBeVisible();
  expect(page.url()).toBe(url);

  // Grouping by protocol adds group headings.
  await page.getByRole("button", { name: "Protocol" }).click();
  await expect(page.getByTestId("interface-group").first()).toBeVisible();
  await expect(page).toHaveURL(/group=protocol/);
});

test("interfaces stacks a chapter per component in scope", async ({ page }) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E interfaces scope",
  );
  await page.goto(`/projects/${id}/interfaces`);
  await expect(page.getByTestId("interface-row").first()).toBeVisible();
  await expect(page.getByTestId("interface-section")).toHaveCount(1);
  // The only component in scope cannot be removed.
  await expect(
    page.getByRole("button", { name: /Remove .* from the scope/ }),
  ).toHaveCount(0);

  // Adding a component adds a chip and a chapter; the address keeps both.
  const bar = page.getByRole("combobox", { name: "Scope and filters" });
  await bar.fill("esc");
  await page
    .getByRole("option", { name: /drone\/esc/ })
    .first()
    .click();
  await expect(page.getByTestId("scope-chip")).toHaveCount(2);
  await expect(page.getByTestId("interface-section")).toHaveCount(2);
  await expect(page).toHaveURL(/scope=.*scope=/);

  // A peer that has a chapter of its own links to it.
  await expect(page.getByTestId("peer-link").first()).toBeVisible();

  // A component with nothing to list starts closed, and opens on request to
  // say why.
  // Backspace in the empty field removes the newest chip, scope chips
  // included: first esc, leaving the flight controller.
  await bar.press("Backspace");
  await expect(page.getByTestId("scope-chip")).toHaveCount(1);
  await expect(page.getByTestId("scope-chip")).toContainText(
    "flight-controller",
  );
  // ...and never the last one.
  await bar.press("Backspace");
  await expect(page.getByTestId("scope-chip")).toHaveCount(1);
  await bar.fill("esc");
  await page
    .getByRole("option", { name: /drone\/esc/ })
    .first()
    .click();
  await page
    .getByRole("button", { name: /Remove .*flight-controller from the scope/ })
    .click();
  await expect(page.getByTestId("interface-section")).toHaveCount(1);
  await expect(page.getByTestId("scope-chip")).toContainText("esc");
  const header = page.getByTestId("interface-section").getByRole("button", {
    name: /esc/,
  });
  await expect(header).toHaveAttribute("aria-expanded", "false");
  await header.click();
  await expect(page.getByTestId("interfaces-empty-scope")).toBeVisible();
});
