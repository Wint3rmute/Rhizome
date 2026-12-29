import { expect, test } from "./fixtures";
import { createFromExample } from "./helpers";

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
