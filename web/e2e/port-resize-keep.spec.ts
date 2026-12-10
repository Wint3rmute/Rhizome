import { expect, type Locator, test } from "./fixtures";
import { createNewProject, replaceModel } from "./helpers";

// Resizing a node keeps its hand-placed ports where they are on screen
// instead of stretching them with the box, so a tidy port layout survives a
// resize. The port must be used by a drawn connection to render at all.
const MODEL = `component "sensor" {
  leaf = true
  port "data" {
    protocol = "mqtt"
    role     = "provider"
  }
}

component "hub" {
  leaf = true
  port "in" {
    protocol = "mqtt"
    role     = "consumer"
  }
}

system "demo" {
  instance "sensor" { source = "sensor" }
  instance "hub" { source = "hub" }

  connection "link" {
    from = "sensor/data"
    to   = "hub/in"
  }
}
`;

async function centerOf(
  locator: Locator,
): Promise<{ x: number; y: number; height: number }> {
  const box = await locator.boundingBox();
  if (!box) throw new Error("element has no bounding box");
  return {
    x: box.x + box.width / 2,
    y: box.y + box.height / 2,
    height: box.height,
  };
}

test("resizing a node keeps its placed ports in place", async ({ page }) => {
  const id = await createNewProject(page, "E2E port resize keep");
  await replaceModel(page, MODEL);
  await page.goto(`/projects/${id}/modeling`);
  await expect(page.getByTestId("diagram-toolbar")).toBeVisible();

  const tree = page.getByTestId("modeling-pane-right");
  for (const name of ["sensor", "hub"]) {
    await tree
      .locator("li", { hasText: name })
      .first()
      .getByRole("checkbox")
      .check();
  }
  await tree.getByRole("button", { name: "sensor", exact: true }).click();
  const canvas = page.getByTestId("diagram-canvas");

  // Place the sensor's port by hand: drag it a little along its side.
  const dotCircle = canvas
    .getByTestId("diagram-port")
    .first()
    .locator("circle")
    .first();
  const start = await centerOf(dotCircle);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x, start.y + 10, { steps: 4 });
  await page.mouse.up();
  const placed = await centerOf(dotCircle);

  // Grow the sensor from its bottom edge.
  const sensor = canvas
    .getByTestId("diagram-node")
    .filter({ hasText: "sensor" });
  const before = await centerOf(sensor);
  const bottom = await centerOf(
    sensor.getByTestId("diagram-resize-handle").nth(1),
  );
  await page.mouse.move(bottom.x, bottom.y);
  await page.mouse.down();
  await page.mouse.move(bottom.x, bottom.y + 120, { steps: 8 });
  await page.mouse.up();

  await expect
    .poll(async () => (await centerOf(sensor)).height)
    .toBeGreaterThan(before.height + 60);
  const after = await centerOf(dotCircle);
  expect(Math.abs(after.x - placed.x)).toBeLessThan(2);
  expect(Math.abs(after.y - placed.y)).toBeLessThan(2);
});
