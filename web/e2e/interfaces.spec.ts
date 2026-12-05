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

test("interfaces re-roots the table when another scope is chosen", async ({
  page,
}) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E interfaces scope",
  );
  await page.goto(`/projects/${id}/interfaces`);
  await expect(page.getByTestId("interface-row").first()).toBeVisible();

  const bar = page.getByRole("combobox", { name: "Scope and filters" });
  await bar.fill("esc");
  await page.getByRole("option", { name: /esc/ }).first().click();
  await expect(page.getByTestId("scope-chip")).toContainText("esc");
  await expect(page).toHaveURL(/scope=/);
});
