import { expect, type Locator, test } from "./fixtures";
import { createNewProject, replaceModel, seedView } from "./helpers";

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
): Promise<{ x: number; y: number; width: number }> {
  const box = await locator.boundingBox();
  if (!box) throw new Error("element has no bounding box");
  return {
    x: box.x + box.width / 2,
    y: box.y + box.height / 2,
    width: box.width,
  };
}

// Sensor sits left of the hub, its port placed by hand on the top side a
// quarter of the way along.
const VIEW = `view "main" {
  system = "demo"

  node "demo/sensor" {
    x      = 0
    y      = 0
    width  = 200
    height = 100

    port "data" {
      side   = "top"
      offset = 0.25
    }
  }

  node "demo/hub" {
    x      = 400
    y      = 0
    width  = 100
    height = 100
  }
}
`;

test("resizing a node keeps its placed ports in place", async ({ page }) => {
  const id = await createNewProject(page, "E2E port resize keep");
  await replaceModel(page, MODEL);
  await seedView(page, id, "main.hcl", VIEW);
  await page.goto(`/projects/${id}/modeling/main.hcl`);
  await expect(page.getByTestId("diagram-toolbar")).toBeVisible();

  // Select the sensor: its port dot only renders on a selected node.
  await page
    .getByTestId("modeling-pane-right")
    .getByRole("button", { name: "sensor", exact: true })
    .click();
  const canvas = page.getByTestId("diagram-canvas");
  const sensor = canvas
    .getByTestId("diagram-node")
    .filter({ hasText: "sensor" });
  const dot = canvas
    .getByTestId("diagram-port")
    .filter({ hasText: "data" })
    .locator("circle")
    .first();
  const before = await centerOf(sensor);
  const placed = await centerOf(dot);

  // Grow the sensor from its bottom-right corner (the edge strips' middles
  // sit under the selected node's connect handles). Proportional stretching
  // would carry the top-side port to the right; it must stay put instead.
  const right = await centerOf(
    sensor.getByTestId("diagram-resize-handle").nth(7),
  );
  await page.mouse.move(right.x, right.y);
  await page.mouse.down();
  await page.mouse.move(right.x + 120, right.y + 40, { steps: 8 });
  await page.mouse.up();

  await expect
    .poll(async () => (await centerOf(sensor)).width)
    .toBeGreaterThan(before.width + 60);
  const after = await centerOf(dot);
  expect(Math.abs(after.x - placed.x)).toBeLessThan(2);
  expect(Math.abs(after.y - placed.y)).toBeLessThan(2);
});
