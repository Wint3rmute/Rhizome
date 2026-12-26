import { expect, test } from "./fixtures";
import {
  createFromExample,
  createNewProject,
  replaceModel,
  seedFile,
} from "./helpers";

// Entering Flows or Connections opens the first one the project has. The
// empty state is only for a project without any.

const MODEL = `component "box" {
  leaf = true
  port "out" {}
  port "in" {}
}

system "home" {
  instance "a" { source = "box" }
  instance "b" { source = "box" }

  connection "reply" {
    from = "b/out"
    to   = "a/in"
  }
  connection "feed" {
    from = "a/out"
    to   = "b/in"
  }
}
`;

test("entering Flows opens the first Flow", async ({ page }) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E first flow",
  );
  await seedFile(
    page,
    id,
    "flows/second.hcl",
    'flow {\n  step "one" {\n    view = "mission"\n  }\n}\n',
  );
  const modeling = `/projects/${id}/modeling/flight-controller.hcl`;
  await page.goto(modeling);
  await expect(page.getByTestId("diagram-canvas")).toBeVisible();

  const flows = page.locator('[data-tour="nav-flows"]');
  const first = /\/flows\/mission-signal-check\/play$/;
  await flows.click();
  await expect(page).toHaveURL(first);
  await expect(page.getByTestId("flow-step-title")).toHaveText(
    "Drone and ground station",
  );

  // Back leaves the page instead of opening the first Flow again.
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`${modeling}$`));

  // So does Escape, also after another Flow was picked.
  await flows.click();
  await expect(page).toHaveURL(first);
  await page
    .getByTestId("flow-list")
    .getByRole("link", { name: /second/ })
    .click();
  await expect(page).toHaveURL(/\/flows\/second\/play$/);
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(new RegExp(`${modeling}$`));
});

test("entering Connections opens the first connection of the list", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E first connection");
  await page.goto(`/projects/${id}/connections`);
  await expect(
    page.getByRole("heading", { name: "No connections yet" }),
  ).toBeVisible();
  await page.goto(`/projects/${id}/flows`);
  await expect(
    page.getByRole("heading", { name: "No Flows yet" }),
  ).toBeVisible();

  await replaceModel(page, MODEL);
  await page.goto(`/projects/${id}/overview`);
  const link = page
    .locator('header[data-tour="navbar"]')
    .getByRole("link", { name: "Connections", exact: true });
  await link.click();
  await expect(page).toHaveURL(
    new RegExp(`/projects/${id}/connections/feed/$`),
  );
  const cards = page.getByTestId("connection-card");
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toContainText("feed");
  await expect(page.getByRole("heading", { name: /Select/ })).toHaveCount(0);

  // Back leaves the page instead of opening the first connection again.
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/projects/${id}/overview$`));
});
