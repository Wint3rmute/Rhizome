import { expect, test } from "./fixtures";
import { createFromExample } from "./helpers";

test("the browser stays put while the inspector switches between selection and view", async ({
  page,
}) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "Browse and inspect",
  );
  await page.goto(`/projects/${id}/modeling/drone.hcl`);
  const browser = page.getByTestId("modeling-pane-left");
  const inspector = page.getByTestId("modeling-pane-right");
  const diagram = browser.getByRole("button", {
    name: "drone.hcl",
    exact: true,
  });
  const diagrams = browser.getByText("Diagrams", { exact: true });
  await diagrams.click();
  await expect(diagram).toBeHidden();
  await expect(page.getByTestId("diagram-canvas")).toBeVisible();
  await expect(browser.getByText("Components", { exact: true })).toBeVisible();
  await diagrams.press("Enter");
  await expect(diagram).toBeInViewport();
  await browser.getByText("battery", { exact: true }).click();
  await expect(inspector.getByTestId("node-inspector")).toBeVisible();
  await expect(diagram).toBeInViewport();
  await inspector.getByRole("tab", { name: "View", exact: true }).click();
  await expect(inspector.getByTestId("view-filters")).toBeVisible();
  await browser
    .getByRole("button", { name: "Inspect connection gps-serial" })
    .press("Enter");
  await expect(inspector.getByTestId("connection-inspector")).toBeVisible();
  await expect(browser.getByLabel("Show connection gps-serial")).toBeChecked();
  await expect(diagram).toBeInViewport();
});

test("narrow inventory keeps the diagram usable and protocols do not depend on Details", async ({
  page,
}) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "Inventory panels",
  );
  await page.goto(`/projects/${id}/inventory`);
  const browser = page.getByTestId("inventory-pane-left");
  await expect(browser.getByTestId("viewer-cinematic-toggle")).toBeInViewport();
  await expect(
    page
      .getByTestId("diagram-toolbar")
      .getByRole("button", { name: /Cinematic/ }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Hide Details" }).click();
  await page.getByRole("tab", { name: "Protocols" }).click();
  await expect(browser.getByTestId("viewer-cinematic-toggle")).toHaveCount(0);
  await page.getByText("analog-video", { exact: true }).first().click();
  await expect(page.getByTestId("protocol-detail-pane")).toBeVisible();
  await page.getByRole("tab", { name: "Systems" }).click();
  await page.getByRole("button", { name: "Show Details" }).click();
  await page.setViewportSize({ width: 768, height: 900 });
  await expect(page.getByTestId("inventory-pane-right")).toBeHidden();
  expect(
    (await page.getByTestId("inventory-diagram").boundingBox())?.width,
  ).toBeGreaterThan(360);
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.getByTestId("inventory-pane-right")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Show Inventory Browser" }).click();
  await page.getByRole("tab", { name: "Protocols" }).click();
  await page
    .getByTestId("inventory-pane-left")
    .getByText("analog-video", { exact: true })
    .click();
  await expect(page.getByTestId("inventory-pane-left")).toBeHidden();
  await expect(page.getByTestId("protocol-detail-pane")).toBeInViewport();
});

test("Flows playback and editing keep separate panels and mobile drawers", async ({
  page,
}) => {
  const id = await createFromExample(page, /Quadcopter Drone/, "Flow panels");
  await page.goto(`/projects/${id}/flows/mission-signal-check/play`);
  const sidebar = page.getByTestId("flows-pane-left");
  await expect(
    page
      .getByTestId("flow-step-panel")
      .getByRole("button", { name: /Cinematic/ }),
  ).toHaveCount(0);
  await sidebar.getByRole("button", { name: "Cinematic settings" }).click();
  await expect(page.getByTestId("viewer-panel")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("viewer-panel")).toBeHidden();
  await page.getByRole("button", { name: "Hide Flows" }).click();
  await page
    .getByTestId("flow-step-panel")
    .getByRole("link", { name: "Edit" })
    .click();
  await expect(page.getByRole("button", { name: "Hide Steps" })).toBeVisible();
  await expect(sidebar.getByTestId("viewer-cinematic-toggle")).toBeInViewport();
  await page.setViewportSize({ width: 390, height: 844 });
  const settings = page.getByRole("button", { name: "Show Step settings" });
  await expect(settings).toBeInViewport();
  expect(
    (await page.getByTestId("flow-stage").boundingBox())?.width,
  ).toBeGreaterThan(300);
  await settings.click();
  await expect(
    page.getByLabel("Search instances and connections"),
  ).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(settings).toBeFocused();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole("link", { name: "Done" }).click();
  await expect(page.getByRole("button", { name: "Show Flows" })).toBeVisible();
});
