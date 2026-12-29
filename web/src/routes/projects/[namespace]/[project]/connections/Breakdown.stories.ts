import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, waitFor, within } from "storybook/test";
import AppContentShell from "../../../../../components/AppContentShell.svelte";
import BreakdownStory from "./BreakdownStory.svelte";

const meta = {
  title: "Pages/Connection breakdown",
  component: BreakdownStory,
  parameters: { layout: "fullscreen" },
  decorators: [() => ({ Component: AppContentShell })],
} satisfies Meta<typeof BreakdownStory>;
export default meta;
type Story = StoryObj<typeof meta>;

function diagramOf(canvasElement: HTMLElement) {
  return within(
    within(canvasElement).getByRole("region", { name: "Realization diagram" }),
  );
}

/** What each component box shows, from left to right: its name and ports. */
function boxes(canvasElement: HTMLElement) {
  const diagram = diagramOf(canvasElement);
  const ports = diagram.queryAllByTestId("diagram-port");
  return diagram
    .getAllByTestId("diagram-node")
    .map((box) => [
      box.querySelector("text"),
      ...ports.filter((p) => p.dataset.nodeId === box.dataset.nodeId),
    ])
    .map((texts) => texts.map((text) => text?.textContent.trim()));
}

/** The drawn line and arrowhead of a hop. */
function wireOf(hop: HTMLElement) {
  const line = hop.querySelector(".diagram-edge-line");
  const head = hop.querySelector(".diagram-edge-head");
  if (!line || !head) throw new Error("This hop is not drawn");
  const middle = (element: Element) => {
    const { left, width } = element.getBoundingClientRect();
    return left + width / 2;
  };
  return {
    solid: !line.hasAttribute("stroke-dasharray"),
    width: getComputedStyle(line).strokeWidth,
    color: line.getAttribute("stroke"),
    pointsLeft: middle(head) < middle(hop),
  };
}

// Without its realization, the last VPN leg of the Homelab route blocks it.
const BLOCKED: [string, string][] = [
  ['realized_by  = ["thinkcentre-wan"]', ""],
];

/** The return visit to a shared uplink is selected, which marks the first.
 * The boxes name the ports of the physical layer. */
export const SharedUplinks: Story = {
  play: async ({ canvasElement }) => {
    await diagramOf(canvasElement).findAllByTestId("diagram-node");
    await expect(boxes(canvasElement)).toEqual([
      ["laptop", "browser"],
      ["router"],
      ["internet"],
      ["ovh"],
      ["internet"],
      ["router"],
      ["thinkcentre", "immich/http"],
    ]);
    const uplinks = diagramOf(canvasElement).getAllByRole("button", {
      name: /home-uplink/,
    });
    await expect(uplinks).toHaveLength(2);
    const [first, second] = uplinks;
    if (!first || !second) throw new Error("Missing shared uplink");
    const canvas = within(canvasElement);
    const diagram = diagramOf(canvasElement);
    await userEvent.click(
      diagram.getByRole("button", { name: /thinkcentre-wan/ }),
    );
    await canvas.findByText("Hop 3");
    const rows = canvas.getAllByTestId("realized-by-row");
    await expect(rows).toHaveLength(3);
    await expect(rows[0]).toHaveTextContent(
      /Hop 1.*ethernet.*thinkcentre.*router/,
    );
    await expect(rows[1]).toHaveTextContent(
      /Hop 2.*home-uplink.*router.*internet/,
    );
    await expect(rows[2]).toHaveTextContent(/Hop 3.*ovh-uplink.*internet.*ovh/);
    const hop = rows[1];
    if (!hop) throw new Error("Missing second hop");
    await userEvent.click(
      within(hop).getByRole("button", { name: /^home-uplink/ }),
    );
    await expect(
      within(canvasElement).getByRole("navigation", {
        name: "Realization path",
      }),
    ).toHaveTextContent(/thinkcentre-wan.*home-uplink/);
    await expect(second).toHaveAttribute("aria-pressed", "true");
    await expect(first).toHaveAttribute("aria-pressed", "false");
    // Both visits take the accent, only the chosen one is heavier. The way back
    // runs against the route, like its arrowhead.
    await expect(wireOf(first)).toEqual({
      solid: true,
      width: "1px",
      color: "var(--accent)",
      pointsLeft: false,
    });
    await expect(wireOf(second)).toEqual({
      solid: true,
      width: "1.5px",
      color: "var(--accent)",
      pointsLeft: true,
    });
    // Dashes are for what leads from a connection to those that realize it.
    for (const line of diagramOf(canvasElement).getAllByTestId(
      "diagram-realization",
    )) {
      await expect(line.querySelector("path")).toHaveAttribute(
        "stroke-dasharray",
        "4 4",
      );
    }
    // The chosen visit runs from the router's port to the internet's.
    const shown = boxes(canvasElement);
    await expect(shown.slice(4)).toEqual([
      ["internet", "home"],
      ["router", "wan"],
      ["thinkcentre", "eth"],
    ]);
    const list = within(
      within(canvasElement).getByTestId("connections-pane-left"),
    );
    await expect(list.getByRole("link", { current: "page" })).toHaveTextContent(
      "photos",
    );
    // Leave the three-hop route visible in the workspace capture.
    await userEvent.click(
      diagram.getByRole("button", { name: /thinkcentre-wan/ }),
    );
    await canvas.findByText("Hop 3");
  },
};

/** Two blockers: the first is selected on opening, the other keeps its warning
 * colour. The list is filtered to one server. */
export const Incomplete: Story = {
  args: {
    edits: [
      ...BLOCKED,
      ['protocol "wifi" {\n  leaf        = true', 'protocol "wifi" {'],
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("region", { name: "Blocking connections" }),
    ).toHaveTextContent(/wifi.*thinkcentre-vpn/);
    await expect(
      diagramOf(canvasElement).getByRole("button", { pressed: true }),
    ).toHaveTextContent("wifi");
    await expect(
      canvas.getByTestId("connections-pane-right"),
    ).toHaveTextContent(/wifi is not a leaf/);
    const list = within(canvas.getByTestId("connections-pane-left"));
    await userEvent.type(list.getByRole("searchbox"), "thinkcentre");
    await expect(list.getAllByTestId("connection-card")).toHaveLength(7);
    await expect(list.getByRole("link", { current: "page" })).toHaveTextContent(
      "photos",
    );
  },
};

/** Phones list each VPN followed by its own hops, scrolled to the blocker. */
export const IncompleteOnPhone: Story = {
  args: { edits: BLOCKED },
  globals: {
    viewport: { value: "mobile2" },
  },
  parameters: {
    viewport: { defaultViewport: "mobile2" },
  },
  play: async ({ canvasElement }) => {
    // Vitest runs the story at its own width; only a phone shows the list.
    if (window.innerWidth >= 600) return;
    const diagram = diagramOf(canvasElement);
    const names = [
      "photos",
      "vpn-network",
      "laptop-vpn",
      "laptop-wan",
      "wifi",
      "home-uplink",
      "ovh-uplink",
      "thinkcentre-vpn",
    ];
    await waitFor(async () => {
      const hops = diagram.getAllByRole("button");
      await expect(hops).toHaveLength(names.length);
      for (const [i, name] of names.entries())
        await expect(hops[i]).toHaveTextContent(name);
    });
    const region = within(canvasElement).getByRole("region", {
      name: "Realization diagram",
    });
    await waitFor(async () => {
      const box = region.getBoundingClientRect();
      const blocker = diagram
        .getByRole("button", { pressed: true })
        .getBoundingClientRect();
      await expect(blocker.top).toBeGreaterThanOrEqual(Math.floor(box.top));
      await expect(blocker.bottom).toBeLessThanOrEqual(Math.ceil(box.bottom));
    });
  },
};

/** Parallel cables, a hop inside a server and a detour through a gateway, all
 * between the operating systems inside the servers. */
export const NestedRoutes: Story = {
  args: { model: "nested-route", connection: "session" },
  play: async ({ canvasElement }) => {
    await diagramOf(canvasElement).findAllByTestId("diagram-node");
    const diagram = diagramOf(canvasElement);
    await expect(diagram.getAllByRole("button")).toHaveLength(12);
    await expect(
      diagram
        .getAllByTestId("diagram-node")
        .filter((box) => box.dataset.nodeId?.startsWith("cluster/switch")),
    ).toHaveLength(2);
    await userEvent.click(diagram.getByRole("button", { name: /inside/ }));
    await expect(
      within(canvasElement).getByRole("navigation", {
        name: "Realization path",
      }),
    ).toHaveTextContent(/session.*query.*ip-link.*inside/);
    // The hop joins two ports of the system inside the same server.
    await expect(boxes(canvasElement).slice(4, 6)).toEqual([
      ["a", "os/local"],
      ["a", "os/eth"],
    ]);
  },
};

/** Three cables side by side, the last one declared from the far end. */
export const ParallelCables: Story = {
  tags: ["no-vrt"],
  args: {
    model: "nested-route",
    connection: "query",
    edits: [
      [
        'from = "a/os/local"\n    to = "a/os/eth"',
        'from = "b/os/local"\n    to = "a/os/local"',
      ],
    ],
  },
  play: async ({ canvasElement }) => {
    await diagramOf(canvasElement).findAllByTestId("diagram-node");
    const diagram = diagramOf(canvasElement);
    await expect(boxes(canvasElement)).toEqual([
      ["a", "db"],
      ["b", "db"],
    ]);
    const cables = ["cable", "second", "inside"].map((name) =>
      diagram.getByRole("button", { name: new RegExp(name) }),
    );
    const rows = cables.map((c) => c.getBoundingClientRect().top);
    await expect(new Set(rows).size).toBe(3);
    await expect(cables.map((c) => wireOf(c).pointsLeft)).toEqual([
      false,
      false,
      true,
    ]);
    const [, , last] = cables;
    if (!last) throw new Error("Missing a cable");
    await userEvent.click(last);
    await expect(boxes(canvasElement)).toEqual([
      ["a", "os/local"],
      ["b", "os/local"],
    ]);
  },
};

/** One cable misses the server and `ip` no longer carries `query`: the route
 * is complete, but its hops and Checks carry warnings. */
export const RouteWarnings: Story = {
  args: {
    model: "nested-route",
    connection: "query",
    edits: [
      ['to = "b/os/eth"', 'to = "spare/eth"'],
      ['protocol "ip" { encapsulates = ["query"] }', 'protocol "ip" {}'],
    ],
  },
  play: async ({ canvasElement }) => {
    await diagramOf(canvasElement).findAllByTestId("diagram-node");
    const canvas = within(canvasElement);
    const diagram = diagramOf(canvasElement);
    await expect(diagram.getByText("Off route")).toBeInTheDocument();
    await expect(diagram.getByText("Incompatible")).toBeInTheDocument();
    await userEvent.click(canvas.getByRole("tab", { name: /Checks/ }));
    for (const code of ["W020", "W021"])
      await expect(canvas.getByText(code)).toBeInTheDocument();
    // Keep the focus ring of that click out of the screenshot.
    (document.activeElement as HTMLElement | null)?.blur();
  },
};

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

/** A click anywhere on a hop's line selects it, and so does Enter. The boxes
 * show the ports of the selected hop's own row. */
export const SelectsAHop: Story = {
  tags: ["no-vrt"],
  play: async ({ canvasElement }) => {
    const diagram = diagramOf(canvasElement);
    await diagram.findAllByTestId("diagram-node");
    const ports = () =>
      diagram.getAllByTestId("diagram-port").map((port) => ({
        name: port.textContent.trim(),
        box: port.dataset.nodeId,
      }));
    await expect(boxes(canvasElement).map(([name]) => name)).toEqual([
      "laptop",
      "router",
      "internet",
      "ovh",
      "internet",
      "router",
      "thinkcentre",
    ]);
    await expect(ports().map(({ name }) => name)).toEqual([
      "browser",
      "immich/http",
    ]);
    // Its name is far to the right of this spot on the line.
    const hop = diagram.getByRole("button", { name: /thinkcentre-wan/ });
    const { left, top } = hop.getBoundingClientRect();
    const spot = document.elementFromPoint(left + 40, top + 6);
    if (!spot || !hop.contains(spot)) throw new Error("the line is not hit");
    await userEvent.click(spot);
    await expect(hop).toHaveAttribute("aria-pressed", "true");
    // On the boxes that its row connects, so not on the routers between them.
    await waitFor(() =>
      expect(ports()).toEqual(
        ["laptop", "ovh", "thinkcentre"].map((box) => ({
          name: "wan-ip",
          box: `homelab/${box}`,
        })),
      ),
    );
    diagram.getByRole("button", { name: /laptop-vpn/ }).focus();
    await userEvent.keyboard("{Enter}");
    await expect(hop).toHaveAttribute("aria-pressed", "false");
    await waitFor(() =>
      expect(ports().map(({ name }) => name)).toEqual([
        "wireguard",
        "wireguard",
        "wireguard",
      ]),
    );
  },
};

export const LegendOnRequest: Story = {
  tags: ["no-vrt"],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const legend = () => canvas.getByLabelText("Legend", { exact: true });
    await expect(legend()).not.toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Legend" }));
    await expect(legend()).toBeVisible();
    const { left, top, right, bottom } = legend().getBoundingClientRect();
    await expect(left >= 0 && top >= 0).toBe(true);
    await expect(right <= window.innerWidth).toBe(true);
    await expect(bottom <= window.innerHeight).toBe(true);
    await expect(legend()).toHaveTextContent("Realized by");
    // The browser closes an automatic popover on Escape, which events made up
    // by a story don't reach.
    await expect(legend()).toHaveAttribute("popover", "auto");
  },
};

/** Ports without a protocol say so. */
export const MissingProtocol: Story = {
  tags: ["no-vrt"],
  args: {
    source: NETWORK.replace(
      'port "http" { protocol = "http" }',
      'port "http" {}',
    ),
    connection: "request",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const heading = await canvas.findByRole("heading", {
      name: "Declared endpoints",
    });
    const section = heading.closest("section");
    if (!section) throw new Error("the endpoints are not a section");
    await expect(within(section).getAllByText(/No protocol/)).toHaveLength(2);
  },
};

/** A direct link through a printer cable, a cable and a speaker: every hop
 * that blocks it is listed, and its warnings stay open while going through. */
export const Blockers: Story = {
  tags: ["no-vrt"],
  args: {
    source: NETWORK.replace(
      "leaf         = true",
      "leaf         = false",
    ).replace(
      'to   = "server/http"',
      'to   = "server/http"\n    realized_by = ["printer-cable", "cable-1", "speaker"]',
    ),
    connection: "request",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const blockers = within(
      await canvas.findByRole("region", { name: "Blocking connections" }),
    );
    await expect(blockers.getAllByRole("button")).toHaveLength(2);
    await userEvent.click(blockers.getByRole("button", { name: "cable-1" }));
    await expect(
      canvas.getByTestId("connections-pane-right"),
    ).toHaveTextContent(
      "ethernet is not a leaf and this connection has no realizing hops.",
    );
    const checks = canvas.getByRole("tab", { name: /Checks/ });
    await userEvent.click(checks);
    for (const code of ["W019", "W020", "W021"])
      await expect(canvas.getAllByText(code, { exact: true })[0]).toBeVisible();
    const speaker = within(
      canvas.getByTestId("breakdown-details"),
    ).getAllByRole("button", { name: /speaker/ })[0];
    if (!speaker) throw new Error("no warning about the speaker");
    await userEvent.click(speaker);
    await expect(speaker).toHaveAttribute("aria-pressed", "true");
    await expect(checks).toHaveAttribute("aria-selected", "true");
  },
};
