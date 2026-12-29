import { expect, test, type Page } from "./fixtures";
import { createFromExample, seedFile, storedFiles } from "./helpers";

// Read-only Flow playback (proposal 0008, step 3): the drone's
// mission-signal-check Flow walks the mission, quadcopter, flight-controller
// and ground-control views and back, a second Flow exercises a projected
// route and a missing target, step links open by label, and nothing the
// reader does writes a view.

const PROJECTED_FLOW = `flow {
  full_name = "Projected control link"

  step "projected" {
    full_name   = "One route between drone and ground station"
    view        = "mission-projected"
    description = "The control link drawn between the **visible** ancestors."

    highlight {
      connections = ["mission/drone-control", "mission/no-such-link"]
    }
  }
}
`;

/** The connections the current step emphasizes, by label. */
function highlightedEdges(page: Page) {
  return page
    .getByTestId("diagram-edge")
    .filter({ has: page.locator('path[stroke="var(--accent)"]') });
}

async function expectStep(
  page: Page,
  step: { n: number; title: string; view: string; edges: string[] },
): Promise<void> {
  const panel = page.getByTestId("flow-step-panel");
  await expect(panel.getByTestId("flow-step-count")).toHaveText(
    `Step ${String(step.n)} of 6`,
  );
  await expect(panel.getByTestId("flow-step-title")).toHaveText(step.title);
  await expect(panel.getByTestId("flow-step-view")).toHaveText(
    `View: ${step.view}`,
  );
  const edges = highlightedEdges(page);
  await expect(edges).toHaveCount(step.edges.length);
  for (const label of step.edges) {
    await expect(edges.filter({ hasText: label })).toHaveCount(1);
  }
  await expect(panel.getByTestId("flow-missing-targets")).toHaveCount(0);
}

function views(files: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(files).filter(([path]) => path.startsWith("views/")),
  );
}

test("plays the drone Flow without touching its views", async ({ page }) => {
  const id = await createFromExample(page, /Quadcopter Drone/, "E2E flows");
  await seedFile(page, id, "flows/projected-check.hcl", PROJECTED_FLOW);
  const before = views(await storedFiles(page));
  expect(Object.keys(before)).toContain("views/mission-projected.hcl");

  // Entering Flows plays the first one. Back leaves the page instead of
  // opening it again, and so does Escape, also after another was picked.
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
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`${modeling}$`));
  const list = page.getByTestId("flow-list");
  await flows.click();
  await expect(page).toHaveURL(first);
  await list.getByRole("link", { name: /Projected control link/ }).click();
  await expect(page).toHaveURL(/\/flows\/projected-check\/play$/);
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(new RegExp(`${modeling}$`));

  // The Flows page lists each Flow and plays the first one; picking another
  // plays it at once.
  await page.goto(`/projects/${id}/flows`);
  await expect(list.getByRole("link")).toHaveCount(2);
  await expect(page).toHaveURL(/\/flows\/mission-signal-check\/play$/);
  await list.getByRole("link", { name: /Projected control link/ }).click();
  await expect(page).toHaveURL(/\/flows\/projected-check\/play$/);
  await list.getByRole("link", { name: /Drone mission signal check/ }).click();
  await expect(page).toHaveURL(/\/flows\/mission-signal-check\/play$/);

  const panel = page.getByTestId("flow-step-panel");
  await expectStep(page, {
    n: 1,
    title: "Drone and ground station",
    view: "mission",
    edges: [],
  });
  await expect(panel.getByRole("button", { name: "Previous" })).toBeDisabled();

  // The controls sit above the step text, so they never move with it.
  const next = panel.getByRole("button", { name: "Next" });
  const firstNext = await next.boundingBox();
  await next.click();
  await expectStep(page, {
    n: 2,
    title: "The operator sends a control command",
    view: "mission",
    edges: ["drone-control"],
  });
  // Highlighted connections pulse, unless the reader asks for less motion
  // (the suite's default).
  const accent = highlightedEdges(page).locator('path[stroke="var(--accent)"]');
  await expect(accent).toHaveCSS("animation-name", "none");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(accent).toHaveCSS("animation-name", "flow-route-in, flow-pulse");
  await page.emulateMedia({ reducedMotion: "reduce" });

  // Arrow keys step too, when focus is outside a text field.
  await page.keyboard.press("ArrowRight");
  await expect(page).toHaveURL(/\/receiver-control$/);
  await expectStep(page, {
    n: 3,
    title: "The receiver commands the flight controller",
    view: "quadcopter",
    edges: ["rc-link"],
  });

  await page.keyboard.press("ArrowRight");
  await expectStep(page, {
    n: 4,
    title: "The flight controller drives the ESC",
    view: "quadcopter",
    edges: ["motor-control"],
  });

  await panel.getByRole("button", { name: "Next" }).click();
  await expectStep(page, {
    n: 5,
    title: "The MCU reads the sensors",
    view: "flight-controller",
    edges: ["spi-imu", "i2c-baro"],
  });
  // The step's Markdown renders.
  await expect(panel.locator("strong", { hasText: "IMU" })).toBeVisible();
  // Its three instances sit in a pulsing spotlight, not a selection frame.
  const spotlights = page.getByTestId("diagram-spotlight");
  await expect(spotlights).toHaveCount(3);
  await expect(page.getByTestId("diagram-selection-frame")).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(spotlights.first()).toHaveCSS(
    "animation-name",
    "flow-fade-in, flow-spotlight",
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await next.boundingBox()).toEqual(firstNext);

  await panel.getByRole("button", { name: "Next" }).click();
  await expectStep(page, {
    n: 6,
    title: "The ground station displays video",
    view: "ground-control",
    edges: ["video-downlink"],
  });
  await expect(panel.getByRole("button", { name: "Finished" })).toBeDisabled();

  // And back: one step with the keyboard, then All steps to the start.
  await page.keyboard.press("ArrowLeft");
  await expectStep(page, {
    n: 5,
    title: "The MCU reads the sensors",
    view: "flight-controller",
    edges: ["spi-imu", "i2c-baro"],
  });
  await panel.getByRole("button", { name: "All steps" }).click();
  await panel.getByRole("link", { name: /Drone and ground station/ }).click();
  await expectStep(page, {
    n: 1,
    title: "Drone and ground station",
    view: "mission",
    edges: [],
  });

  // The player has no Exit button; Escape still leaves Flows, for the
  // Overview when the reader came from no other page.
  await expect(panel.getByRole("button", { name: "Exit" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(new RegExp(`/projects/${id}/overview$`));

  // A step link opens that step directly.
  await page.goto(
    `/projects/${id}/flows/mission-signal-check/play/sensor-input`,
  );
  await expectStep(page, {
    n: 5,
    title: "The MCU reads the sensors",
    view: "flight-controller",
    edges: ["spi-imu", "i2c-baro"],
  });

  // A deleted step offers the Flow's steps instead.
  await page.goto(`/projects/${id}/flows/mission-signal-check/play/gone`);
  const missingStep = page.getByTestId("flow-step-missing");
  await expect(missingStep).toContainText("no step “gone”");
  await missingStep
    .getByRole("link", { name: /The ground station displays video/ })
    .click();
  await expect(page).toHaveURL(/\/video-output$/);

  // A projected route is highlighted between the visible ancestors, and a
  // missing target is reported without blocking the step.
  await page.goto(`/projects/${id}/flows/projected-check/play/projected`);
  await expect(panel.getByTestId("flow-step-view")).toHaveText(
    "View: mission-projected",
  );
  await expect(highlightedEdges(page)).toHaveCount(1);
  await expect(highlightedEdges(page)).toContainText("drone-control");
  const missing = panel.getByTestId("flow-missing-targets");
  await expect(missing.locator("li")).toHaveCount(1);
  await expect(missing).toContainText(
    "mission/no-such-link does not exist in this view's system",
  );
  await expect(panel.getByRole("button", { name: "Finished" })).toBeDisabled();

  // Playback never writes a view.
  expect(views(await storedFiles(page))).toEqual(before);
});

test("docks the player at the bottom of a phone screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const id = await createFromExample(page, /Quadcopter Drone/, "E2E phone");
  await page.goto(`/projects/${id}/flows/mission-signal-check/play`);
  await expect(page.getByRole("button", { name: "Show Flows" })).toBeVisible();

  const panel = page.getByTestId("flow-step-panel");
  const next = panel.getByRole("button", { name: "Next" });
  await expect(next).toBeVisible();
  const first = await next.boundingBox();
  // Within thumb reach: the controls are at the very bottom of the page,
  // just above the app's status bar.
  const player = await page.getByTestId("flow-player").boundingBox();
  const playerBottom = (player?.y ?? 0) + (player?.height ?? 0);
  expect(playerBottom - ((first?.y ?? 0) + (first?.height ?? 0))).toBeLessThan(
    24,
  );
  expect(844 - playerBottom).toBeLessThan(48);

  // A step with a longer or shorter text leaves them where they were.
  await next.click();
  await expect(panel.getByTestId("flow-step-count")).toHaveText("Step 2 of 6");
  expect(await next.boundingBox()).toEqual(first);

  // The step list opens above the controls, within the screen.
  await panel.getByRole("button", { name: "All steps" }).click();
  const list = await panel
    .getByRole("list", { name: "All steps" })
    .boundingBox();
  expect(list?.y ?? -1).toBeGreaterThanOrEqual(0);
  expect((list?.y ?? 0) + (list?.height ?? 0)).toBeLessThanOrEqual(
    first?.y ?? 0,
  );
  expect(list?.x ?? -1).toBeGreaterThanOrEqual(0);
  expect((list?.x ?? 0) + (list?.width ?? 0)).toBeLessThanOrEqual(390);
});
