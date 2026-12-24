import { expect, test, type Locator, type Page } from "./fixtures";
import {
  createNewProject,
  replaceModel,
  seedFile,
  storedFiles,
} from "./helpers";

// Realization is edited from the connection inspector through update_connection:
// removing one, undoing it, and adding the hops of a route. Drives the real UI
// and reads the VFS back, so it pins what reaches the file.

// fund-transfer is declared last so it is drawn on top of http-request: the two
// edges overlap, and a click lands on the top one.
const MODEL = `protocol "payment" {}
protocol "https" {
  leaf         = true
  encapsulates = ["payment"]
}
component "bank" {
  leaf = true
  port "pay" {
    protocol = "payment"
  }
  port "web" {
    protocol = "https"
  }
}
system "banking" {
  instance "bank-a" {
    source = "bank"
  }
  instance "bank-b" {
    source = "bank"
  }
  connection "http-request" {
    from = "bank-a/web"
    to   = "bank-b/web"
  }
  connection "fund-transfer" {
    from        = "bank-a/pay"
    to          = "bank-b/pay"
    realized_by = ["http-request"]
  }
}
`;

// A request reaches the server over cables through a router. A printer hangs on
// the same router, and a protocol of its own links the client and the server.
const NETWORK = `protocol "http" {}
protocol "audio" { leaf = true }
protocol "ethernet" {
  leaf         = true
  encapsulates = ["http"]
}
component "box" {
  leaf = true
  port "http" { protocol = "http" }
  port "eth" { protocol = "ethernet" }
  port "jack" { protocol = "audio" }
}
system "network" {
  instance "client" { source = "box" }
  instance "router" { source = "box" }
  instance "server" { source = "box" }
  instance "printer" { source = "box" }
  connection "cable-1" {
    from = "client/eth"
    to   = "router/eth"
  }
  connection "cable-2" {
    from = "router/eth"
    to   = "server/eth"
  }
  connection "printer-cable" {
    from = "router/eth"
    to   = "printer/eth"
  }
  connection "speaker" {
    from = "client/jack"
    to   = "server/jack"
  }
  connection "request" {
    from = "client/http"
    to   = "server/http"
  }
}
`;

const NETWORK_VIEW = `view "network" {
  system = "network"
  node "network/client" {
    x = 100
    y = 100
  }
  node "network/router" {
    x = 400
    y = 400
  }
  node "network/server" {
    x = 700
    y = 100
  }
  connection "speaker" {
    hidden = true
  }
}
`;

async function systemText(page: Page): Promise<string> {
  const files = await storedFiles(page);
  return files["main.hcl"] ?? "";
}

// The seeded instances are listed but not placed; ticking their tree rows
// places them in the open view, which draws the connections between them.
async function placeInstances(page: Page): Promise<void> {
  const tree = page.getByTestId("modeling-pane-right");
  for (const name of ["bank-a", "bank-b"]) {
    await tree
      .locator("li", { hasText: name })
      .first()
      .getByRole("checkbox")
      .check();
  }
  // Both land on the same spot; move bank-b aside so the edges are clickable.
  await tree.getByRole("button", { name: "bank-b", exact: true }).click();
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("ArrowRight");
  }
}

async function openConnection(page: Page, label: string): Promise<void> {
  const edge = page
    .getByTestId("diagram-canvas")
    .getByTestId("diagram-edge")
    .filter({ hasText: label })
    .first();
  await expect(edge).toBeVisible();
  await edge.click({ force: true });
  await expect(page.getByTestId("connection-inspector")).toBeVisible();
  await expect(
    page.getByTestId("connection-inspector").getByLabel("Connection name"),
  ).toHaveValue(label);
}

/** RGBA of a shape's stroke. The browser reports a colour that is being
 * animated in another notation than the same colour at rest. */
function strokeColor(shape: Locator): Promise<number[]> {
  return shape.evaluate((element) => {
    const context = new OffscreenCanvas(1, 1).getContext("2d");
    if (!context) throw new Error("no 2D canvas");
    context.fillStyle = getComputedStyle(element).stroke;
    context.fillRect(0, 0, 1, 1);
    return [...context.getImageData(0, 0, 1, 1).data];
  });
}

// A realization is one row of an accordion; its details and buttons show once
// it is open.
async function openRealization(page: Page, label: string): Promise<Locator> {
  const row = page
    .getByTestId("realized-by-row")
    .filter({ has: page.getByText(label, { exact: true }) });
  await row.locator("summary").click();
  await expect(row.locator("dl")).toBeVisible();
  return row;
}

test("a realization can be removed, and undo brings it back", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E realization");
  await replaceModel(page, MODEL);
  await page.goto(`/projects/${id}/modeling`);
  await expect(page.getByTestId("diagram-toolbar")).toBeVisible();
  await placeInstances(page);
  await openConnection(page, "fund-transfer");

  const connection = page.getByTestId("connection-attributes");
  const realized = connection.getByTestId("realized-by-list");
  await expect(realized.getByText("http-request")).toBeVisible();
  const status = connection.getByTestId("realization-status");
  await expect(status).toHaveText("Complete");
  // The list spans the pane from edge to edge.
  const edges = await realized.evaluate((list) => {
    const scroller = list.closest(".overflow-y-auto");
    if (!scroller) throw new Error("the inspector's pane does not scroll");
    const pane = scroller.getBoundingClientRect();
    const { left, width } = list.getBoundingClientRect();
    return {
      left: left - pane.left,
      right: scroller.clientWidth - width,
    };
  });
  expect(edges).toEqual({ left: 0, right: 0 });

  // Remove the realization: fund-transfer is no longer complete.
  const remove = realized.getByRole("button", {
    name: "Remove realization http-request",
  });
  await expect(remove).toBeHidden();
  const row = await openRealization(page, "http-request");
  await expect(row).toContainText("bank-a → bank-b");
  await expect(row).toContainText("web → web");
  await remove.click();
  await expect(realized.getByText("http-request")).toBeHidden();
  await expect(status).toHaveText("Incomplete");
  await expect
    .poll(async () => (await systemText(page)).includes("realized_by"), {
      timeout: 10_000,
    })
    .toBe(false);

  // Undo restores the realization in the file.
  await page.keyboard.press("ControlOrMeta+z");
  await expect
    .poll(async () => (await systemText(page)).includes("realized_by"), {
      timeout: 10_000,
    })
    .toBe(true);
  // Undo also clears the canvas selection, so the inspector is reopened.
  await openConnection(page, "fund-transfer");
  await expect(
    page
      .getByTestId("connection-attributes")
      .getByTestId("realized-by-list")
      .getByText("http-request"),
  ).toBeVisible();
});

test("the connections that realize the selected one pulse", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E pulse");
  // `request` runs over `speaker`, which runs over `cable-1`. The view hides
  // `speaker`, so of the two layers only the cable is drawn.
  await replaceModel(
    page,
    NETWORK.replace(`protocol "audio" { leaf = true }`, `protocol "audio" {}`)
      .replace(
        `to   = "server/http"`,
        `to   = "server/http"
    realized_by = ["speaker"]`,
      )
      .replace(
        `to   = "server/jack"`,
        `to   = "server/jack"
    realized_by = ["cable-1"]`,
      ),
  );
  await seedFile(page, id, "views/network.hcl", NETWORK_VIEW);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(`/projects/${id}/modeling/network.hcl`);
  await expect(page.getByTestId("diagram-toolbar")).toBeVisible();

  const pulsing = page
    .getByTestId("diagram-canvas")
    .locator(".diagram-edge--realizing");
  await expect(pulsing).toHaveCount(0);
  await openConnection(page, "request");
  await expect(pulsing).toHaveText(["cable-1"]);
  await expect(pulsing).toHaveCSS(
    "animation-name",
    /realization-pulse, .*realization-in$/,
  );
  // The inspector lists the hidden layer, and names the cable under it.
  const hidden = await openRealization(page, "speaker");
  await expect(hidden.getByText("cable-1", { exact: true })).toBeVisible();
  await expect(hidden).toContainText("Not in this view");

  // A hop added later pulses too, in step with the first.
  await page
    .getByTestId("connection-attributes")
    .getByLabel("Add realization")
    .selectOption({ label: "cable-2: router → server" });
  await expect(pulsing).toHaveText(["cable-1", "cable-2"]);
  const starts = await pulsing.evaluateAll((edges) =>
    edges.map((edge) => edge.getAnimations()[0]?.startTime),
  );
  expect(starts[0]).toBeGreaterThan(0);
  expect(starts[1]).toBe(starts[0]);
  const drawn = await openRealization(page, "cable-2");
  await expect(
    drawn.getByRole("button", { name: "Show on canvas" }),
  ).toBeVisible();

  // Nothing realizes a cable.
  await openConnection(page, "cable-1");
  await expect(pulsing).toHaveCount(0);

  // A hop keeps its look when its owner is selected, and takes a second from
  // there to turn yellow (daisyUI's `warning`), on the line and around the name.
  // The fade-in is held where it starts, so that the test sets the time.
  await page.addStyleTag({
    content:
      ".diagram-edge--realizing { animation-play-state: paused !important; }",
  });
  const hop = page.getByTestId("diagram-edge").filter({ hasText: "cable-2" });
  const line = hop.locator(".diagram-edge-line");
  const frame = hop.locator("rect");
  const seek = (time: number) =>
    hop.evaluate((edge, at) => {
      for (const animation of edge.getAnimations()) {
        animation.pause();
        animation.currentTime = at;
      }
    }, time);
  const grey = await strokeColor(line);
  const yellow = [245, 176, 46, 255];
  await openConnection(page, "request");
  await expect(pulsing).toHaveText(["cable-1", "cable-2"]);
  await seek(0);
  expect(await strokeColor(line)).toEqual(grey);
  expect(await strokeColor(frame)).toEqual(grey);
  await expect(line).toHaveCSS("stroke-width", "1px");
  await seek(500);
  await expect(line).toHaveCSS("stroke-width", "1.25px");
  await seek(1000);
  expect(await strokeColor(line)).toEqual(yellow);
  expect(await strokeColor(frame)).toEqual(yellow);
  await expect(line).toHaveCSS("stroke-width", "1.5px");
  // From there on it pulses.
  await seek(2000);
  expect(await strokeColor(line)).not.toEqual(yellow);

  // Whoever asks for less motion gets the yellow at once, without the pulse.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(hop).toHaveCSS("animation-name", "none");
  expect(await strokeColor(line)).toEqual(yellow);
  expect(await strokeColor(frame)).toEqual(yellow);
});

test("the hops of a route are offered one after the other", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E hops");
  await replaceModel(page, NETWORK);
  await seedFile(page, id, "views/network.hcl", NETWORK_VIEW);
  await page.goto(`/projects/${id}/modeling/network.hcl`);
  await expect(page.getByTestId("diagram-toolbar")).toBeVisible();
  await openConnection(page, "request");

  const connection = page.getByTestId("connection-attributes");
  const picker = connection.getByLabel("Add realization");
  const options = picker.locator("option");
  await expect(options).toHaveText([
    "Add realization…",
    "Continues the route",
    "cable-1: client → router",
    "cable-2: router → server",
    "Other connections",
    "printer-cable: router → printer",
    "Cannot carry http",
    "speaker: client → server",
  ]);

  // From the router on, one cable arrives and the other one leads further.
  await picker.selectOption({ label: "cable-1: client → router" });
  await expect(options).toHaveText([
    "Add realization…",
    "Completes the route",
    "cable-2: router → server",
    "Continues the route",
    "printer-cable: router → printer",
    "Cannot carry http",
    "speaker: client → server",
  ]);

  await picker.selectOption({ label: "cable-2: router → server" });
  await expect(connection.getByTestId("realization-status")).toHaveText(
    "Complete",
  );
  await expect
    .poll(() => systemText(page), { timeout: 10_000 })
    .toMatch(/realized_by\s*=\s*\["cable-1", "cable-2"\]/);

  // One hop is open at a time.
  const second = await openRealization(page, "cable-2");
  const first = await openRealization(page, "cable-1");
  await expect(second.locator("dl")).toBeHidden();

  // A cable is on a leaf protocol, so there is nothing to pick.
  await first.getByRole("button", { name: "Show on canvas" }).click();
  await expect(
    page.getByTestId("connection-inspector").getByLabel("Connection name"),
  ).toHaveValue("cable-1");
  await expect(connection.getByTestId("leaf-note")).toContainText(
    "ethernet is a leaf protocol",
  );
  await expect(picker).toHaveCount(0);
});
