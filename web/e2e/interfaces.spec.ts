import { expect, test } from "./fixtures";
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

  // Backspace in the empty field removes the newest chip, scope chips
  // included: first esc, leaving the flight controller.
  await bar.press("Backspace");
  await expect(page.getByTestId("scope-chip")).toHaveCount(1);
  await expect(page.getByTestId("scope-chip")).toContainText(
    "flight-controller",
  );
  // ...down to the last one, which can go too: the page then says so, and
  // the address keeps it empty instead of reopening the default.
  await bar.press("Backspace");
  await expect(page.getByTestId("scope-chip")).toHaveCount(0);
  await expect(page.getByTestId("interfaces-no-scope")).toContainText(
    "No component selected",
  );
  await page.reload();
  await expect(page.getByTestId("interfaces-no-scope")).toBeVisible();
  await bar.fill("esc");
  await page
    .getByRole("option", { name: /drone\/esc/ })
    .first()
    .click();
  await expect(page.getByTestId("interface-section")).toHaveCount(1);
  await expect(page.getByTestId("scope-chip")).toContainText("esc");
  const header = page.getByTestId("interface-section").getByRole("button", {
    name: /esc/,
  });
  // A component with nothing to list starts open like every other chapter,
  // so its note says at once why the chapter is empty; it still closes on
  // request.
  await expect(header).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByTestId("interfaces-empty-scope")).toBeVisible();
  await header.click();
  await expect(header).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByTestId("interfaces-empty-scope")).toBeHidden();
});

test("interfaces takes the highlighted suggestion on Enter and remembers the filters", async ({
  page,
}) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E interfaces memory",
  );
  await page.goto(`/projects/${id}/interfaces`);
  await expect(page.getByTestId("interface-row").first()).toBeVisible();

  // A half-typed value completes to the highlighted suggestion, not itself.
  const bar = page.getByRole("combobox", { name: "Scope and filters" });
  await bar.fill("tag:contr");
  await expect(page.getByRole("option", { name: /tag:control/ })).toBeVisible();
  await bar.press("Enter");
  await expect(page.getByTestId("filter-chip")).toHaveText(/tag:control/);

  // The expression survives a reload with a bare address...
  await page.goto(`/projects/${id}/interfaces`);
  await expect(page.getByTestId("filter-chip")).toHaveText(/tag:control/);
  // ...and a trip to another page and back.
  await page.getByRole("link", { name: "Overview" }).click();
  await page
    .locator("header.app-navbar")
    .getByRole("link", { name: "Interfaces", exact: true })
    .click();
  await expect(page.getByTestId("filter-chip")).toHaveText(/tag:control/);

  // Removing it is remembered too.
  await page.getByRole("button", { name: "Remove filter tag:control" }).click();
  await expect(page.getByTestId("filter-chip")).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("filter-chip")).toHaveCount(0);
});

test("interfaces focuses the scope bar on S, so a query can be typed at once", async ({
  page,
}) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E interfaces shortcut",
  );
  await page.goto(`/projects/${id}/interfaces`);
  const rows = page.getByTestId("interface-row");
  await expect(rows.first()).toBeVisible();

  // The bar shows its shortcut while it is not focused.
  const bar = page.getByRole("combobox", { name: "Scope and filters" });
  await expect(page.getByTestId("scope-bar-shortcut")).toHaveText("S");

  // S focuses the bar without typing an "s"; the next keys go into it.
  await page.locator("body").click({ position: { x: 5, y: 500 } });
  await expect(bar).not.toBeFocused();
  await page.keyboard.press("s");
  await expect(bar).toBeFocused();
  await expect(bar).toHaveValue("");
  await expect(page.getByTestId("scope-bar-shortcut")).toHaveCount(0);
  await page.keyboard.type("tag:rf");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("filter-chip")).toHaveText(/tag:rf/);

  // Inside the bar, S is just a letter.
  await page.keyboard.type("s");
  await expect(bar).toHaveValue("s");
});
