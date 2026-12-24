import { expect, test, type Page } from "./fixtures";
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
  await expect(status).toHaveText("complete");

  // Remove the realization: fund-transfer is no longer complete.
  await realized
    .getByRole("button", { name: "Remove realization http-request" })
    .click();
  await expect(realized.getByText("http-request")).toBeHidden();
  await expect(status).toHaveText("incomplete");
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
    "complete",
  );
  await expect
    .poll(() => systemText(page), { timeout: 10_000 })
    .toMatch(/realized_by\s*=\s*\["cable-1", "cable-2"\]/);

  // A cable is on a leaf protocol, so there is nothing to pick.
  await connection
    .getByRole("button", { name: "Select cable-1 on canvas" })
    .click();
  await expect(
    page.getByTestId("connection-inspector").getByLabel("Connection name"),
  ).toHaveValue("cable-1");
  await expect(connection.getByTestId("leaf-note")).toContainText(
    "ethernet is a leaf protocol",
  );
  await expect(picker).toHaveCount(0);
});
