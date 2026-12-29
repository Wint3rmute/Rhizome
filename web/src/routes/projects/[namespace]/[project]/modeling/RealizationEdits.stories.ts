import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { storyProject } from "../../../../../storyProject";
import { hitTarget, pinCanvasSize } from "./diagramStoryCanvas";
import ModelingPage from "./ModelingPage.svelte";

// What the connection inspector of the Modeling page writes to `realized_by`.
const node = (path: string, x: number, y: number) =>
  `  node "${path}" {\n    x = ${String(x)}\n    y = ${String(y)}\n  }\n`;

// `fund-transfer` is realized by `http-request`.
const banking = storyProject("Realization edits", {
  "main.hcl": `protocol "payment" {}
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
`,
  "views/banking.hcl": `view "banking" {
  system = "banking"
${node("banking/bank-a", 100, 100)}${node("banking/bank-b", 600, 100)}}
`,
});

// A request reaches the server over cables through a router. A printer hangs on
// the same router, and a protocol of its own links the client and the server.
const network = storyProject("Realization hops", {
  "main.hcl": `protocol "http" {}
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
`,
  "views/network.hcl": `view "network" {
  system = "network"
${node("network/client", 100, 100)}${node("network/router", 400, 400)}${node("network/server", 700, 100)}  connection "speaker" {
    hidden = true
  }
}
`,
});

const meta = {
  title: "Pages/Diagrams/Realization Edits",
  component: ModelingPage,
  parameters: { layout: "fullscreen" },
  tags: ["no-vrt"],
  args: { projectId: banking.id },
  loaders: [() => banking.seed()],
} satisfies Meta<typeof ModelingPage>;

export default meta;
type Story = StoryObj<typeof meta>;

async function open(canvasElement: HTMLElement) {
  const canvas = await pinCanvasSize(canvasElement);
  const page = within(canvasElement);
  const user = userEvent.setup();
  const inspector = () => within(page.getByTestId("connection-inspector"));
  const attributes = () => within(page.getByTestId("connection-attributes"));
  return {
    canvas,
    page,
    user,
    inspector,
    attributes,
    /** Selects a connection by a click on its name on the canvas. */
    select: async (label: string) => {
      const name = (
        await page.findAllByTestId("diagram-connection-label")
      ).find((text) => text.textContent.trim() === label);
      if (!name) throw new Error(`no connection ${label} on the canvas`);
      await user.click(hitTarget(name));
      await waitFor(() =>
        expect(inspector().getByLabelText("Connection name")).toHaveValue(
          label,
        ),
      );
    },
    /** Opens the accordion row of a realization. */
    openRow: async (label: string) => {
      const row = attributes()
        .getAllByTestId("realized-by-row")
        .find((candidate) =>
          within(candidate).queryByText(label, { exact: true }),
        );
      if (!row) throw new Error(`no realization ${label}`);
      const summary = row.querySelector("summary");
      if (!summary) throw new Error("the row does not open");
      await user.click(summary);
      await waitFor(() => expect(row.querySelector("dl")).toBeVisible());
      return row;
    },
  };
}

export const RemoveAndUndo: Story = {
  play: async ({ canvasElement }) => {
    const { canvas, user, attributes, select, openRow } =
      await open(canvasElement);
    await select("fund-transfer");
    const list = () => within(attributes().getByTestId("realized-by-list"));
    await expect(list().getByText("http-request")).toBeVisible();
    const status = attributes().getByTestId("realization-status");
    await expect(status).toHaveTextContent("Complete");
    // The list spans the pane from edge to edge.
    const element = attributes().getByTestId("realized-by-list");
    const scroller = element.closest(".overflow-y-auto");
    if (!scroller) throw new Error("the inspector's pane does not scroll");
    const pane = scroller.getBoundingClientRect();
    const { left, width } = element.getBoundingClientRect();
    await expect([left - pane.left, scroller.clientWidth - width]).toEqual([
      0, 0,
    ]);

    const remove = list().getByRole("button", {
      name: "Remove realization http-request",
    });
    await expect(remove).not.toBeVisible();
    const row = await openRow("http-request");
    await expect(row).toHaveTextContent("bank-a → bank-b");
    await expect(row).toHaveTextContent("web → web");
    await user.click(remove);
    await waitFor(() =>
      expect(
        attributes().queryByTestId("realized-by-list")?.textContent ?? "",
      ).not.toContain("http-request"),
    );
    await expect(status).toHaveTextContent("Incomplete");
    await waitFor(async () =>
      expect(await banking.read()).not.toContain("realized_by"),
    );

    await user.click(canvas);
    await user.keyboard("{Control>}z{/Control}");
    await banking.saves(/realized_by = \["http-request"\]/);
    await select("fund-transfer");
    await expect(list().getByText("http-request")).toBeVisible();
  },
};

/** The picker offers first the hops that continue the route, then the rest,
 * and last those that cannot carry the connection's protocol. */
export const HopsOneAfterTheOther: Story = {
  args: { projectId: network.id },
  loaders: [() => network.seed()],
  play: async ({ canvasElement }) => {
    const { user, inspector, attributes, select, openRow } =
      await open(canvasElement);
    await select("request");
    const picker = () =>
      attributes().getByLabelText<HTMLSelectElement>("Add realization");
    const options = () =>
      [...picker().querySelectorAll("option")].map((option) =>
        option.textContent.trim(),
      );
    await expect(options()).toEqual([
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
    await user.selectOptions(picker(), "cable-1: client → router");
    await waitFor(() =>
      expect(options()).toEqual([
        "Add realization…",
        "Completes the route",
        "cable-2: router → server",
        "Continues the route",
        "printer-cable: router → printer",
        "Cannot carry http",
        "speaker: client → server",
      ]),
    );
    await user.selectOptions(picker(), "cable-2: router → server");
    await waitFor(() =>
      expect(attributes().getByTestId("realization-status")).toHaveTextContent(
        "Complete",
      ),
    );
    await network.saves(/realized_by\s*=\s*\["cable-1", "cable-2"\]/);

    // One hop is open at a time.
    const [hop1, hop2] = attributes().getAllByTestId("realized-by-row");
    await expect(hop1).toHaveTextContent(/Hop 1.*cable-1/);
    await expect(hop2).toHaveTextContent(/Hop 2.*cable-2/);
    const second = await openRow("cable-2");
    const first = await openRow("cable-1");
    await waitFor(() => expect(second.querySelector("dl")).not.toBeVisible());

    // A cable is on a leaf protocol, so there is nothing to pick.
    await user.click(
      within(first).getByRole("button", { name: "Show on canvas" }),
    );
    await waitFor(() =>
      expect(inspector().getByLabelText("Connection name")).toHaveValue(
        "cable-1",
      ),
    );
    await expect(attributes().getByTestId("leaf-note")).toHaveTextContent(
      "ethernet is a leaf protocol",
    );
    await expect(attributes().queryByLabelText("Add realization")).toBeNull();
  },
};
