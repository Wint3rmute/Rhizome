import type { CDPSession, Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { createFromExample } from "./helpers";

// A tablet: wide enough for the editor, driven by fingers only.
test.use({ hasTouch: true, viewport: { width: 1180, height: 820 } });

type At = [number, number];

async function send(cdp: CDPSession, type: string, fingers: At[]) {
  await cdp.send("Input.dispatchTouchEvent", {
    type: type as "touchStart" | "touchMove" | "touchEnd",
    touchPoints: fingers.map(([x, y], id) => ({ x, y, id })),
  });
}

/** Drags every finger from its start to its end, then lifts them all. */
async function swipe(page: Page, from: At[], to: At[]) {
  const cdp = await page.context().newCDPSession(page);
  await send(cdp, "touchStart", from);
  for (let step = 1; step <= 8; step++) {
    await send(
      cdp,
      "touchMove",
      from.map(([x, y], i) => {
        const [endX, endY] = to[i] ?? [x, y];
        return [x + ((endX - x) * step) / 8, y + ((endY - y) * step) / 8];
      }),
    );
  }
  await send(cdp, "touchEnd", []);
  await cdp.detach();
}

async function centre(target: Locator): Promise<At> {
  const box = await target.boundingBox();
  if (!box) throw new Error("not on screen");
  return [box.x + box.width / 2, box.y + box.height / 2];
}

async function camera(canvas: Locator) {
  const viewBox = (await canvas.getAttribute("viewBox")) ?? "";
  const [x = 0, y = 0, width = 0] = viewBox.split(" ").map(Number);
  return { x, y, width };
}

async function openDrone(page: Page) {
  const id = await createFromExample(page, /^Quadcopter Drone/, "touch");
  await page.goto(`/projects/${id}/modeling/drone.hcl`);
  await expect(page.getByTestId("view-filters")).toBeVisible();
  const canvas = page.getByTestId("diagram-canvas");
  const battery = canvas
    .getByTestId("diagram-node")
    .filter({ hasText: /^\s*battery/ });
  await expect(battery).toBeVisible();
  return { id, canvas, battery };
}

test("one finger pans the diagram, even over a component", async ({ page }) => {
  const { canvas, battery } = await openDrone(page);
  const before = await camera(canvas);
  const transform = await battery.getAttribute("transform");

  const [x, y] = await centre(battery);
  await swipe(page, [[x, y]], [[x + 60, y + 90]]);

  await expect
    .poll(async () => (await camera(canvas)).x)
    .toBeLessThan(before.x);
  expect((await camera(canvas)).y).toBeLessThan(before.y);
  await expect(battery).toHaveAttribute("transform", transform ?? "");
});

test("a tapped component can be dragged", async ({ page }) => {
  const { canvas, battery } = await openDrone(page);
  const transform = await battery.getAttribute("transform");
  const before = await camera(canvas);

  const [x, y] = await centre(battery);
  await page.touchscreen.tap(x, y);
  await expect(canvas.getByTestId("diagram-resize-handle")).not.toHaveCount(0);
  // Upwards: the battery already sits on the bottom edge of its parent.
  await swipe(page, [[x, y]], [[x, y - 80]]);

  await expect(battery).not.toHaveAttribute("transform", transform ?? "");
  expect(await camera(canvas)).toEqual(before);
});

test("two fingers zoom the diagram, not the page", async ({ page }) => {
  const { canvas } = await openDrone(page);
  const before = await camera(canvas);
  const [x, y] = await centre(canvas);

  await swipe(
    page,
    [
      [x - 40, y],
      [x + 40, y],
    ],
    [
      [x - 120, y],
      [x + 120, y],
    ],
  );

  await expect
    .poll(async () => (await camera(canvas)).width)
    .toBeLessThan(before.width / 2);
  expect(await page.evaluate(() => window.visualViewport?.scale)).toBe(1);
});

test("diagram text cannot be selected", async ({ page }) => {
  const { canvas } = await openDrone(page);
  await expect(canvas).toHaveCSS("user-select", "none");
  await expect(canvas).toHaveCSS("touch-action", "none");
});

test("an embedded diagram pinches without zooming the page", async ({
  page,
}) => {
  const { id } = await openDrone(page);
  await page.goto(`/projects/${id}/embed/drone.hcl`);
  const canvas = page.locator("svg.diagram-surface");
  await expect(canvas.getByTestId("diagram-node").first()).toBeVisible();
  const before = await camera(canvas);
  const [x, y] = await centre(canvas);

  await swipe(
    page,
    [
      [x - 40, y],
      [x + 40, y],
    ],
    [
      [x - 120, y],
      [x + 120, y],
    ],
  );

  await expect
    .poll(async () => (await camera(canvas)).width)
    .toBeLessThan(before.width / 2);
  expect(await page.evaluate(() => window.visualViewport?.scale)).toBe(1);
});
