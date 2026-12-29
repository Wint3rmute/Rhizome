import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "./fixtures";
import {
  createFromExample,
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
  const tree = page.getByTestId("model-browser");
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

test("Connections searches every hop and keeps the list beside the breakdown", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E connection browser");
  await replaceModel(page, NETWORK);
  await page.goto(`/projects/${id}/overview`);
  await page
    .locator("header.app-navbar")
    .getByRole("link", { name: "Connections", exact: true })
    .click();
  const pane = page.getByTestId("connections-pane-left");
  const cards = pane.getByTestId("connection-card");
  const search = pane.getByRole("searchbox", { name: "Search connections" });
  await expect(cards).toHaveCount(5);
  await search.fill("ETHERNET");
  await expect(cards).toHaveCount(3);
  await cards.filter({ hasText: "cable-2" }).click();
  await expect(page).toHaveURL(
    new RegExp(`/projects/${id}/connections/cable-2/$`),
  );
  await expect(
    page.getByTestId("connection-breakdown").getByRole("heading", { level: 1 }),
  ).toContainText("cable-2");
  await expect(search).toHaveValue("ETHERNET");
  await cards.filter({ hasText: "cable-1" }).click();
  await expect(
    page.getByTestId("connection-breakdown").locator("h1"),
  ).toContainText("cable-1");
  await page.goBack();
  await expect(pane.locator('[aria-current="page"]')).toContainText("cable-2");
  await search.fill("unknown");
  await expect(pane.getByText(/No connection matches/)).toBeVisible();
  await search.fill("server/http");
  await expect(cards).toHaveCount(1);
  await cards.click();
  await expect(
    page.getByTestId("connection-breakdown").locator("h1"),
  ).toContainText("request");
  await page.getByRole("button", { name: "Hide Connections" }).click();
  await expect(pane).toBeHidden();
  await page.getByRole("button", { name: "Show Connections" }).click();
  await expect(search).toHaveValue("server/http");
});

test("a click anywhere on a hop, or Enter, selects it and shows its ports on the boxes", async ({
  page,
}) => {
  const id = await createFromExample(page, /homelab/i, "E2E breakdown ports");
  await page.goto(`/projects/${id}/connections/photos/`);
  const chart = page.getByRole("region", { name: "Realization diagram" });
  await expect(chart.getByTestId("diagram-node")).toHaveText([
    /laptop$/,
    /router$/,
    /internet$/,
    /ovh$/,
    /internet$/,
    /router$/,
    /thinkcentre$/,
  ]);
  const ports = chart.getByTestId("diagram-port");
  await expect(ports).toHaveText(["browser", "immich/http"]);
  // Its name is far to the right of this spot on the line.
  const hop = chart.getByRole("button", { name: /thinkcentre-wan/ });
  await hop.click({ position: { x: 40, y: 6 } });
  await expect(hop).toHaveAttribute("aria-pressed", "true");
  // On the boxes that its row connects, so not on the routers between them.
  await expect(ports).toHaveText(["wan-ip", "wan-ip", "wan-ip"]);
  for (const [i, place] of ["laptop", "ovh", "thinkcentre"].entries()) {
    await expect(ports.nth(i)).toHaveAttribute(
      "data-node-id",
      `homelab/${place}`,
    );
  }
  await chart.getByRole("button", { name: /laptop-vpn/ }).press("Enter");
  await expect(hop).toHaveAttribute("aria-pressed", "false");
  await expect(ports).toHaveText(["wireguard", "wireguard", "wireguard"]);
});

// Another connection, or more or fewer layers, is another view of the diagram
// and gets the transition of a switch between two diagrams in Modeling.
test("the breakdown glides to another connection and to fewer layers", async ({
  page,
}) => {
  const id = await createFromExample(page, /homelab/i, "E2E breakdown glide");
  // The suite runs with reduced motion, which makes every transition cut.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.clock.install();
  await page.goto(`/projects/${id}/connections/photos/`);
  const chart = page.getByRole("region", { name: "Realization diagram" });
  const layers = page.getByLabel("Visible layers");
  const box = (name: string) =>
    chart.locator(`[data-node-id="homelab/${name}"]`);
  const hop = (label: string) =>
    chart.getByTestId("diagram-edge").filter({ hasText: label }).first();
  const place = async (name: string) => {
    const bounds = await box(name).first().boundingBox();
    if (!bounds) throw new Error(`${name} is not drawn`);
    return bounds;
  };
  /** The middle of a line of boxes that goes from the laptop to `last`. */
  const middle = async (last: string) => {
    const [from, to] = [await place("laptop"), await place(last)];
    return {
      x: (from.x + to.x + to.width) / 2,
      y: from.y + from.height / 2,
    };
  };
  /** Every breakdown has that point at the same place on the page. */
  const expectMiddle = async (last: string) => {
    const { x, y } = await middle(last);
    expect(Math.abs(x - centre.x)).toBeLessThan(2);
    expect(Math.abs(y - centre.y)).toBeLessThan(2);
  };
  await expect(hop("laptop-vpn")).toBeVisible();
  await page.getByRole("tab", { name: "HCL" }).click();
  // Time stands still from here until runFor. The target only has to be later
  // than the page's clock.
  await page.clock.pauseAt(Date.now() + 60_000);

  const start = await place("ovh");
  const centre = await middle("thinkcentre");
  const open = async (name: string) => {
    await page
      .getByTestId("connection-card")
      .filter({ hasText: new RegExp(`^\\s*${name}`) })
      .click();
    // A link is followed after the next frame.
    await page.clock.runFor(50);
    await expect(
      page.getByTestId("connection-breakdown").locator("h1"),
    ).toContainText(name);
  };
  await open("laptop-vpn");
  // Halfway through the default 800 ms only what both have is left.
  await page.clock.runFor(400);
  const between = await place("ovh");
  await expect(hop("laptop-vpn")).toHaveCount(1);
  await expect(box("thinkcentre").first()).toHaveAttribute("opacity", "0");
  await page.clock.runFor(800);
  const end = await place("ovh");
  expect(between.x).toBeGreaterThan(start.x + 10);
  expect(end.x).toBeGreaterThan(between.x + 10);
  expect(Math.abs(between.y + between.height / 2 - centre.y)).toBeLessThan(2);
  await expectMiddle("ovh");
  await expect(box("thinkcentre")).toHaveCount(0);
  // What was chosen for the last connection is not carried over.
  await expect(page.getByRole("tab", { name: /Checks/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(layers).toHaveValue("3");

  await layers.selectOption("1");
  await page.clock.runFor(400);
  const wider = await place("ovh");
  await expect(hop("wifi")).toHaveAttribute("opacity", "0");
  await page.clock.runFor(800);
  const widest = await place("ovh");
  expect(wider.width).toBeGreaterThan(end.width + 1);
  expect(widest.width).toBeGreaterThan(wider.width + 1);
  await expect(hop("wifi")).toHaveCount(0);
  await expectMiddle("ovh");

  // A leaf has no layers to choose from, which leaves the page as it is.
  await open("wifi");
  await expect(layers).toHaveCount(0);
  await page.clock.runFor(1000);
  await expectMiddle("router");

  // Neither does a long name in a narrower window.
  await page.setViewportSize({ width: 1024, height: 768 });
  const top = async () => (await chart.boundingBox())?.y;
  const before = await top();
  await page.getByRole("button", { name: "Show Connections" }).click();
  await open("thinkcentre-vpn");
  await expect(layers).toBeVisible();
  expect(await top()).toBe(before);
});

test("the details keep their height, can be resized and hidden, and the diagram takes the room", async ({
  page,
}) => {
  const id = await createFromExample(page, /homelab/i, "E2E breakdown details");
  await page.goto(`/projects/${id}/connections/photos/`);
  const chart = page.getByRole("region", { name: "Realization diagram" });
  const details = page.getByTestId("breakdown-details");
  const heightOf = async (part: typeof chart) =>
    Math.round((await part.boundingBox())?.height ?? 0);
  const [diagram, start] = [await heightOf(chart), await heightOf(details)];

  // Hops with more or less to say about them leave the diagram as it is.
  for (const name of [/laptop-wan/, /wifi/]) {
    await chart.getByRole("button", { name }).click();
    expect(await heightOf(chart)).toBe(diagram);
  }

  const splitter = page.getByRole("slider", { name: "Resize details panel" });
  await splitter.press("ArrowUp");
  await splitter.press("ArrowUp");
  expect(await heightOf(details)).toBe(start + 16);
  expect(await heightOf(chart)).toBe(diagram - 16);
  const handle = await splitter.boundingBox();
  if (!handle) throw new Error("the splitter is not drawn");
  const [x, y] = [handle.x + 200, handle.y + handle.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - 60, { steps: 4 });
  await page.mouse.up();
  expect(await heightOf(details)).toBe(start + 76);
  // However far it is dragged, the diagram keeps half of the page.
  await page.mouse.move(x, y - 60);
  await page.mouse.down();
  await page.mouse.move(x, 0, { steps: 4 });
  await page.mouse.up();
  const breakdown = page.getByTestId("connection-breakdown");
  const tallest = await heightOf(details);
  expect(tallest).toBeLessThanOrEqual(
    Math.ceil((await heightOf(breakdown)) / 2),
  );

  await page.getByRole("button", { name: "Hide details" }).click();
  await expect(details).toBeHidden();
  await expect(splitter).toBeHidden();
  expect(await heightOf(chart)).toBeGreaterThan(diagram);
  await page.reload();
  await expect(chart).toBeVisible();
  await expect(details).toBeHidden();
  // The header still says what is selected.
  await chart.getByRole("button", { name: /wifi/ }).click();
  await expect(
    page.getByRole("navigation", { name: "Realization path" }),
  ).toContainText(/laptop-wan.*wifi/);
  // Any tab brings the details back at the same height, also the current one.
  await page.getByRole("tab", { name: /Checks/ }).click();
  await expect(details).toBeVisible();
  expect(await heightOf(details)).toBe(tallest);
});

test("the legend opens on request and closes with Escape", async ({ page }) => {
  const id = await createFromExample(page, /homelab/i, "E2E breakdown legend");
  await page.goto(`/projects/${id}/connections/photos/`);
  const legend = page.getByLabel("Legend", { exact: true });
  await expect(legend).toBeHidden();
  await page.getByRole("button", { name: "Legend" }).click();
  await expect(legend).toBeVisible();
  await expect(legend).toBeInViewport({ ratio: 1 });
  await expect(legend).toContainText("Realized by");
  await page.keyboard.press("Escape");
  await expect(legend).toBeHidden();
});

test("untyped endpoints name the missing protocol", async ({ page }) => {
  const id = await createNewProject(page, "E2E missing protocols");
  await replaceModel(
    page,
    NETWORK.replace('port "http" { protocol = "http" }', 'port "http" {}'),
  );
  await page.goto(`/projects/${id}/connections/request/`);
  const endpoints = page.getByTestId("connections-pane-right");
  await expect(endpoints.getByText(/No protocol/)).toHaveCount(2);
});

test("the project menu keeps Connections reachable at tablet widths", async ({
  page,
}) => {
  await createNewProject(page, "E2E tablet navbar");
  const nav = page.locator("header.app-navbar");
  const menu = nav.getByRole("button", { name: "Toggle navigation menu" });
  const connections = nav.getByRole("link", {
    name: "Connections",
    exact: true,
  });
  await page.setViewportSize({ width: 1024, height: 768 });
  await menu.click();
  await connections.click();
  await expect(page.getByTestId("connections-pane-left")).toBeVisible();
  await page.setViewportSize({ width: 1279, height: 768 });
  await expect(menu).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 768 });
  await expect(menu).toBeHidden();
  await expect(connections).toHaveAttribute("aria-current", "page");
});

test("Checks, layer limit and selected branch survive recompiling the model", async ({
  page,
}) => {
  const id = await createFromExample(page, /homelab/i, "E2E layer selection");
  await page.goto(`/projects/${id}/connections/photos/`);
  const chart = page.getByRole("region", { name: "Realization diagram" });
  const layers = page.getByLabel("Visible layers");
  await chart.getByRole("button", { name: /thinkcentre-wan/ }).click();
  const checks = page.getByRole("tab", { name: /Checks/ });
  await checks.click();
  await layers.selectOption("3");
  await expect(checks).toHaveAttribute("aria-selected", "true");
  await page.locator("select#warning-level").selectOption("business");
  await expect(checks).toHaveAttribute("aria-selected", "true");
  await expect(layers).toHaveValue("3");
  await expect(chart.getByRole("button", { pressed: true })).toContainText(
    "thinkcentre-vpn",
  );
  await layers.selectOption("5");
  await chart
    .getByRole("button", { name: /home-uplink/ })
    .last()
    .click();
  await page.getByRole("tab", { name: "HCL" }).click();
  // Scroll away from the selected occurrence before the next recompile.
  await page.setViewportSize({ width: 1280, height: 520 });
  await expect
    .poll(() => chart.evaluate((el) => el.scrollHeight - el.clientHeight))
    .toBeGreaterThan(0);
  await chart.evaluate((el) => (el.scrollTop = 0));
  await page.locator("select#warning-level").selectOption("component");
  await expect(page.getByRole("tab", { name: "HCL" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(
    page.getByRole("navigation", { name: "Realization path" }),
  ).toContainText("thinkcentre-wan");
  await expect(
    chart.getByRole("button", { name: /home-uplink/ }).last(),
  ).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => chart.evaluate((el) => el.scrollTop)).toBe(0);
});

test("phone groups each VPN and its own hops, and keeps search open across recompiles", async ({
  page,
}) => {
  const id = await createFromExample(
    page,
    /homelab/i,
    "E2E compact connections",
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/projects/${id}/connections/photos/`);
  const chart = page.getByRole("region", { name: "Realization diagram" });
  await expect(chart.getByRole("button")).toHaveText([
    /photos/,
    /vpn-network/,
    /laptop-vpn/,
    /laptop-wan/,
    /wifi/,
    /home-uplink/,
    /ovh-uplink/,
    /thinkcentre-vpn/,
    /thinkcentre-wan/,
    /ethernet/,
    /home-uplink/,
    /ovh-uplink/,
  ]);
  await page.getByRole("button", { name: "Show Connections" }).click();
  const list = page.getByTestId("connections-pane-left");
  await list.getByRole("searchbox").fill("photos");
  await page.locator("select#warning-level").selectOption("business");
  await expect(list).toBeVisible();
  await expect(list.getByRole("searchbox")).toHaveValue("photos");
  await list.locator('[aria-current="page"]').click();
  await expect(chart).toBeVisible();
  await expect(list).toBeHidden();
});

test("phone keeps the selected hop in view on opening and when layers change", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E phone blocker");
  const homelab = await readFile("../examples/homelab/main.hcl", "utf8");
  await replaceModel(
    page,
    homelab
      .replace('realized_by  = ["thinkcentre-wan"]', "")
      // A protocol can have the name of the icon in front of it.
      .replaceAll(/(protocol +(?:= )?)"wifi"/g, '$1"leaf"'),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/projects/${id}/connections/photos/`);
  const chart = page.getByRole("region", { name: "Realization diagram" });
  const selected = chart.getByRole("button", { pressed: true });
  await expect(selected).toContainText("thinkcentre-vpn");
  await expect(selected).toBeInViewport({ ratio: 0.9 });
  for (const layers of ["3", "5"]) {
    await page.getByLabel("Visible layers").selectOption(layers);
    await expect(selected).toBeInViewport({ ratio: 0.9 });
  }
});

test("the inspector opens the full realization, including its HCL", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E breakdown");
  // A protocol can list another one twice.
  await replaceModel(
    page,
    MODEL.replace('["payment"]', '["payment", "https", "https"]'),
  );
  await page.goto(`/projects/${id}/modeling`);
  await placeInstances(page);
  await openConnection(page, "fund-transfer");
  await page.getByRole("link", { name: "Open connection breakdown" }).click();
  await expect(page).toHaveURL(
    new RegExp(`/projects/${id}/connections/fund-transfer/$`),
  );
  const chart = page.getByRole("region", { name: "Realization diagram" });
  await chart.getByRole("button", { name: /http-request/ }).click();
  await expect(page.getByText("https can carry payment.")).toBeVisible();
  await expect(
    page.getByTestId("protocol-attributes").getByText("payment, https"),
  ).toBeVisible();
  await page.getByRole("tab", { name: "HCL" }).click();
  await expect(page.locator("pre").first()).toContainText(
    'connection "http-request"',
  );
  await page.getByLabel("Visible layers").selectOption("1");
  await expect(chart.getByRole("button", { name: /http-request/ })).toHaveCount(
    0,
  );
  await expect(page.locator("pre").first()).toContainText(
    'realized_by = ["http-request"]',
  );
});

test("a direct link finds every blocking hop and separates route warnings", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E blockers");
  await replaceModel(
    page,
    NETWORK.replace("leaf         = true", "leaf         = false").replace(
      'to   = "server/http"',
      'to   = "server/http"\n    realized_by = ["printer-cable", "cable-1", "speaker"]',
    ),
  );
  await page.goto(`/projects/${id}/connections/request/`);
  const blockers = page.getByRole("region", { name: "Blocking connections" });
  await expect(blockers.getByRole("button")).toHaveCount(2);
  await blockers.getByRole("button", { name: "cable-1" }).click();
  await expect(
    page.getByText(
      "ethernet is not a leaf and this connection has no realizing hops.",
    ),
  ).toBeVisible();
  await page.getByRole("tab", { name: /Checks/ }).click();
  for (const code of ["W019", "W020", "W021"])
    await expect(page.getByText(code, { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "Hide Inspector" }).click();
  const inspector = page.getByTestId("connections-pane-right");
  const diagram = page.getByRole("region", { name: "Realization diagram" });
  await diagram.getByRole("button", { name: /cable-1/ }).click();
  await expect(inspector).toBeHidden();
  await page.setViewportSize({ width: 1024, height: 768 });
  // The list of warnings stays open while going through it.
  const warnings = page.getByTestId("breakdown-details");
  const incompatible = warnings
    .getByRole("button", { name: /speaker/ })
    .first();
  await incompatible.click();
  await expect(incompatible).toHaveAttribute("aria-pressed", "true");
  await expect(inspector).toBeHidden();
  await expect(page.getByRole("tab", { name: /Checks/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.goto(`/projects/${id}/connections/missing/`);
  await expect(page.getByText("Connection not found")).toBeVisible();
});

test("the scope picker keeps identical declarations separate on a narrow screen", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E scoped breakdown");
  await replaceModel(
    page,
    MODEL.replace('system "banking"', 'component "pair"') +
      `
system "banking" {
  instance "west" { source = "pair" }
  instance "east" { source = "pair" }
}
`,
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/projects/${id}/connections/fund-transfer/`);
  await page.getByRole("link", { name: "banking/west/fund-transfer" }).click();
  await expect(
    page.getByRole("heading", { name: /banking\/west/ }),
  ).toBeVisible();
  const chart = page.getByRole("region", { name: "Realization diagram" });
  await chart.getByRole("button", { name: /http-request/ }).click();
  await page.getByRole("link", { name: "Open as root" }).click();
  await expect(
    page.getByRole("heading", { name: /banking\/west.*http-request/ }),
  ).toBeVisible();
  await expect(chart.getByRole("button")).toHaveCount(1);
  await page.getByRole("button", { name: "Show Connections" }).click();
  const list = page.getByTestId("connections-pane-left");
  await list.getByRole("searchbox").fill("banking/east/fund-transfer");
  await list.getByTestId("connection-card").click();
  await expect(list).toBeHidden();
  await expect(
    page.getByTestId("connection-breakdown").locator("h1"),
  ).toContainText("banking/east");
});

test("an invalid realization links to the compiler error instead of inventing a route", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E invalid breakdown");
  await replaceModel(page, MODEL.replace('["http-request"]', '["missing"]'));
  await page.goto(`/projects/${id}/connections/fund-transfer/`);
  const diagnostic = page.getByRole("link", { name: /E017.*missing/ });
  await expect(diagnostic).toBeVisible();
  const line =
    MODEL.split("\n").findIndex((row) =>
      row.includes('connection "fund-transfer"'),
    ) + 1;
  await expect(diagnostic).toHaveAttribute(
    "href",
    `/projects/${id}/code?file=main.hcl&line=${line}`,
  );
  await diagnostic.click();
  // Code consumes the line parameter once it has moved the cursor.
  await expect(
    page.locator(".monaco-editor").first().locator(".active-line-number"),
  ).toHaveText(String(line));
});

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
  const rows = connection.getByTestId("realized-by-row");
  await expect(rows.nth(0)).toContainText(/Hop 1.*cable-1/);
  await expect(rows.nth(1)).toContainText(/Hop 2.*cable-2/);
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

test("repair a VPN hop and undo from the realization picker without leaving photos", async ({
  page,
}) => {
  const id = await createFromExample(page, /homelab/i, "E2E edit breakdown");
  await page.goto(`/projects/${id}/connections/photos/`);
  const chart = page.getByRole("region", { name: "Realization diagram" });
  const pane = page.getByTestId("connections-pane-right");
  const title = page.getByTestId("connection-breakdown").locator("h1");
  await chart.getByRole("button", { name: /thinkcentre-vpn/ }).click();
  await pane
    .getByRole("button", { name: "Remove realization thinkcentre-wan" })
    .click();
  await expect(pane.getByTestId("realization-status")).toHaveText("Incomplete");
  const picker = pane.getByLabel("Add realization");
  const candidate = picker
    .locator("option")
    .filter({ hasText: /^thinkcentre-wan:/ });
  await picker.focus();
  await picker.selectOption({ label: await candidate.innerText() });
  await expect(pane.getByTestId("realization-status")).toHaveText("Complete");
  await expect(picker).toBeFocused();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(pane.getByTestId("connection-name-input")).toHaveValue(
    "thinkcentre-vpn",
  );
  await expect(pane.getByTestId("realization-status")).toHaveText("Incomplete");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(pane.getByTestId("realization-status")).toHaveText("Complete");
  await expect(title).toContainText("photos");
});

test("renaming a hop follows its declaration and preserves the root through undo", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E rename hop");
  await replaceModel(page, MODEL);
  await page.goto(`/projects/${id}/connections/fund-transfer/`);
  const diagram = page.getByRole("region", { name: "Realization diagram" });
  await diagram.getByRole("button", { name: /http-request/ }).click();
  await page.getByRole("tab", { name: "HCL" }).click();
  const input = page.getByTestId("connection-name-input");
  await input.fill("secure-request");
  await input.press("Enter");
  const path = page.getByRole("navigation", { name: "Realization path" });
  await expect(path).toContainText(/fund-transfer.*secure-request/);
  await expect(page.locator("pre").first()).toContainText(
    'connection "secure-request"',
  );
  await expect(page).toHaveURL(/\/connections\/fund-transfer\/$/);
  await page.locator("body").press("ControlOrMeta+z");
  await expect(path).toContainText(/fund-transfer.*http-request/);
  await expect(input).toHaveValue("http-request");
});

test("an incomplete root keeps its selection, layers and HCL through rename and undo", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E rename root");
  await replaceModel(
    page,
    MODEL.replace("leaf         = true", "leaf         = false"),
  );
  await page.goto(`/projects/${id}/connections/fund-transfer/`);
  const path = page.getByRole("navigation", { name: "Realization path" });
  await expect(path).toContainText("http-request");
  await path.getByRole("button", { name: "fund-transfer" }).click();
  await page.getByRole("tab", { name: "HCL" }).click();
  const layers = page.getByLabel("Visible layers");
  await layers.selectOption("1");
  const input = page.getByTestId("connection-name-input");
  await input.fill("settlement");
  await input.press("Enter");
  async function expectRoot(label: string) {
    await expect(page).toHaveURL(new RegExp(`/connections/${label}/`));
    await expect(input).toHaveValue(label);
    await expect(layers).toHaveValue("1");
    await expect(page.locator("pre").first()).toContainText(
      `connection "${label}"`,
    );
  }
  await expectRoot("settlement");
  await page.locator("body").press("ControlOrMeta+z");
  await expectRoot("fund-transfer");
  await page.locator("body").press("ControlOrMeta+Shift+z");
  await expectRoot("settlement");
});

test("Connections can undo a Modeling rename and follow its new URL on redo", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E shared rename");
  await replaceModel(page, MODEL);
  await page.goto(`/projects/${id}/modeling`);
  await placeInstances(page);
  await openConnection(page, "fund-transfer");
  const name = page.getByTestId("connection-name-input");
  await name.fill("settlement");
  await name.press("Enter");
  const link = page.getByRole("link", { name: "Open connection breakdown" });
  await expect(link).toHaveAttribute("href", /connections\/settlement\//);
  await link.click();
  await expect(page).toHaveURL(/connections\/settlement\//);
  await page.locator("body").press("ControlOrMeta+z");
  await expect(page).toHaveURL(/connections\/fund-transfer\//);
  await expect(name).toHaveValue("fund-transfer");
  await page.locator("body").press("ControlOrMeta+Shift+z");
  await expect(page).toHaveURL(/connections\/settlement\//);
  await expect(name).toHaveValue("settlement");
});
