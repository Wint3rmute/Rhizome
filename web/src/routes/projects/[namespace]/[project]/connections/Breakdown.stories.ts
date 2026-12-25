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

// Without its realization, the last VPN leg of the Homelab route blocks it.
const BLOCKED: [string, string][] = [
  ['realized_by  = ["thinkcentre-wan"]', ""],
];

/** The return visit to a shared uplink is selected, which marks the first. */
export const SharedUplinks: Story = {
  play: async ({ canvasElement }) => {
    const uplinks = diagramOf(canvasElement).getAllByRole("button", {
      name: /home-uplink/,
    });
    await expect(uplinks).toHaveLength(2);
    const [first, second] = uplinks;
    if (!first || !second) throw new Error("Missing shared uplink");
    await userEvent.click(second);
    await expect(second).toHaveAttribute("aria-pressed", "true");
    await expect(first).toHaveAttribute("aria-pressed", "false");
    const list = within(
      within(canvasElement).getByTestId("connections-pane-left"),
    );
    await expect(list.getByRole("link", { current: "page" })).toHaveTextContent(
      "photos",
    );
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
    await expect(canvas.getByText(/wifi is not a leaf/)).toBeInTheDocument();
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
    const diagram = diagramOf(canvasElement);
    await expect(diagram.getAllByRole("button")).toHaveLength(12);
    await expect(diagram.getAllByTitle("cluster/switch")).toHaveLength(2);
    await userEvent.click(diagram.getByRole("button", { name: /inside/ }));
    await expect(
      within(canvasElement).getByRole("navigation", {
        name: "Realization path",
      }),
    ).toHaveTextContent(/session.*query.*ip-link.*inside/);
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
