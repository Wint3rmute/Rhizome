import { expect, type Page, test } from "./fixtures";
import { createFromExample, skipTourIfPresent } from "./helpers";

// The Viewer section is transient presentation state: the toggle and sliders
// drive the modeling canvas without writing the model or the open view.

async function openCinematicView(page: Page, projectName: string) {
  const id = await createFromExample(page, /Quadcopter Drone/, projectName);
  await page.goto(`/projects/${id}/modeling`);
  await skipTourIfPresent(page);
  await page.locator("button", { hasText: "power-paths.hcl" }).first().click();
  await expect(page).toHaveURL(/power-paths\.hcl$/);
  await expect(page.getByTestId("viewer-panel")).toBeVisible();
}

async function enableCinematic(page: Page) {
  const toggle = page.getByTestId("viewer-cinematic-toggle");
  await expect(toggle).toBeEnabled();
  await toggle.check();
  await expect(toggle).toBeChecked();
}

async function pressRange(page: Page, testId: string, key: "Home" | "End") {
  const slider = page.getByTestId(testId);
  await slider.focus();
  await slider.press(key);
}

test("the cinematic toggle and sliders drive the canvas and node slabs", async ({
  page,
}) => {
  await openCinematicView(page, "E2E cinematic controls");

  const canvas = page.getByTestId("diagram-canvas");
  const toggle = page.getByTestId("viewer-cinematic-toggle");
  await expect(toggle).not.toBeChecked();
  await expect(canvas).not.toHaveClass(/diagram-cinematic/);

  await enableCinematic(page);
  await expect(canvas).toHaveClass(/diagram-cinematic/);
  await expect
    .poll(() => canvas.evaluate((el) => getComputedStyle(el).transform))
    .not.toBe("none");

  const slabs = canvas.getByTestId("diagram-node-slab");
  await expect(slabs.first()).toBeVisible();
  const slabOpacity = await slabs.first().getAttribute("opacity");
  expect(Number(slabOpacity)).toBeCloseTo(0.15, 2);

  await pressRange(page, "viewer-rotate-x", "Home");
  await expect(page.getByTestId("viewer-rotate-x-value")).toHaveText("0°");
  await expect(canvas).toHaveAttribute("style", /--cinematic-rx: 0deg/);

  await pressRange(page, "viewer-rotate-z", "Home");
  await expect(page.getByTestId("viewer-rotate-z-value")).toHaveText("-90°");
  await expect(canvas).toHaveAttribute("style", /--cinematic-rz: -90deg/);

  await pressRange(page, "viewer-scale", "End");
  await expect(page.getByTestId("viewer-scale-value")).toHaveText("1.50");
  await expect(canvas).toHaveAttribute("style", /--cinematic-scale: 1\.5/);

  await pressRange(page, "viewer-depth", "Home");
  await expect(page.getByTestId("viewer-depth-value")).toHaveText("0px");
  await expect(slabs).toHaveCount(0);

  await pressRange(page, "viewer-depth", "End");
  await expect(page.getByTestId("viewer-depth-value")).toHaveText("10px");
  await expect(slabs.first()).toBeVisible();

  await pressRange(page, "viewer-opacity", "Home");
  await expect(page.getByTestId("viewer-opacity-value")).toHaveText("0.00");
  await expect(slabs.first()).toHaveAttribute("opacity", "0");

  await pressRange(page, "viewer-opacity", "End");
  await expect(page.getByTestId("viewer-opacity-value")).toHaveText("1.00");
  await expect(slabs.first()).toHaveAttribute("opacity", "1");
});

test("panning follows the pointer under the cinematic tilt and scale", async ({
  page,
}) => {
  await openCinematicView(page, "E2E cinematic panning");
  await enableCinematic(page);
  await pressRange(page, "viewer-scale", "End");

  const canvas = page.getByTestId("diagram-canvas");
  await expect
    .poll(() => canvas.evaluate((el) => getComputedStyle(el).transform))
    .not.toBe("none");

  const node = canvas.getByText("battery", { exact: true }).first();
  await expect(node).toBeVisible();
  const area = await canvas.boundingBox();
  if (!area) throw new Error("canvas has no bounding box");
  const startX = area.x + area.width / 2;
  const startY = area.y + area.height / 2;

  // Focus the canvas, then Space+drag from its centre. Starting on whatever
  // is under the centre is fine: onNodeMouseDown gives Space-pan priority
  // over selection and dragging.
  await page.mouse.click(startX, startY);
  const before = await node.boundingBox();
  if (!before) throw new Error("battery node has no bounding box");
  const beforeCenter = {
    x: before.x + before.width / 2,
    y: before.y + before.height / 2,
  };

  const dx = 120;
  const dy = 40;
  await page.keyboard.down("Space");
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + dx, startY + dy, { steps: 10 });
  await page.mouse.up();
  await page.keyboard.up("Space");

  await expect
    .poll(async () => {
      const after = await node.boundingBox();
      if (!after) return Number.POSITIVE_INFINITY;
      const afterCenter = {
        x: after.x + after.width / 2,
        y: after.y + after.height / 2,
      };
      return Math.hypot(
        afterCenter.x - beforeCenter.x - dx,
        afterCenter.y - beforeCenter.y - dy,
      );
    })
    .toBeLessThan(2);
});

test("explore/ re-uses the viewer panel to drive the cinematic tilt", async ({
  page,
}) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E explore cinematic",
  );
  await page.goto(`/projects/${id}/explore`);
  await skipTourIfPresent(page);

  // The modeling Viewer section is re-used in the explore sidebar.
  const panel = page.getByTestId("viewer-panel");
  await expect(panel).toBeVisible();
  const toggle = page.getByTestId("viewer-cinematic-toggle");
  await expect(toggle).not.toBeChecked();

  // The scene <svg> is the first one in the canvas: node icons nest inside
  // it, the text-only toolbar adds none.
  const stage = page.getByTestId("explore-canvas").locator("svg").first();
  await expect(stage).not.toHaveClass(/diagram-cinematic/);

  await expect(toggle).toBeEnabled();
  await toggle.check();
  await expect(toggle).toBeChecked();
  await expect(stage).toHaveClass(/diagram-cinematic/);
  await expect(stage).toHaveAttribute("style", /--cinematic-rx: 45deg/);
  await expect
    .poll(() => stage.evaluate((el) => getComputedStyle(el).transform))
    .not.toBe("none");

  const slabs = page
    .getByTestId("explore-canvas")
    .getByTestId("diagram-node-slab");
  await expect(slabs.first()).toBeVisible();
});

test("every Viewer slider track has the same position and length", async ({
  page,
}) => {
  await openCinematicView(page, "E2E cinematic slider alignment");
  await enableCinematic(page);
  // Widen a value label so text widths differ between rows.
  await pressRange(page, "viewer-rotate-z", "Home");
  await expect(page.getByTestId("viewer-rotate-z-value")).toHaveText("-90°");

  const ids = [
    "viewer-rotate-x",
    "viewer-rotate-z",
    "viewer-scale",
    "viewer-depth",
    "viewer-opacity",
  ];
  const boxes = await Promise.all(
    ids.map((id) => page.getByTestId(id).boundingBox()),
  );
  const [first, ...rest] = boxes;
  expect(first).not.toBeNull();
  for (const box of rest) {
    expect(box?.x).toBeCloseTo(first!.x, 0);
    expect(box?.width).toBeCloseTo(first!.width, 0);
  }
});
