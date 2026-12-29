import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { mount, unmount } from "svelte";
import NetStatus from "./NetStatus.svelte";
import type { NetActivitySnapshot } from "../netActivity";
import type { LiveStatusSnapshot } from "../liveStatus";

// The bottom bar's network cell on a server backend. Every snapshot and the
// clock are fixed, so the captures never depend on timing.
const NOW = Date.UTC(2026, 11, 21, 18, 0, 0);

const idle: NetActivitySnapshot = {
  count: 0,
  label: null,
  error: null,
  visible: false,
  fading: false,
  requests: [],
  lastFailure: null,
  unsaved: [],
  saving: false,
};

const connected: LiveStatusSnapshot = {
  state: "open",
  since: NOW - 4 * 60_000,
  projects: ["ada/drone"],
  lastNoticeAt: NOW - 12_000,
  attempt: 0,
  nextRetryAt: null,
};

const reconnecting: LiveStatusSnapshot = {
  ...connected,
  state: "reconnecting",
  since: NOW - 40_000,
  attempt: 3,
  nextRetryAt: NOW + 4_000,
};

const meta = {
  title: "Overview/NetStatus",
  component: NetStatus,
  args: { activity: idle, live: connected, now: NOW },
} satisfies Meta<typeof NetStatus>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Anchors the cell bottom-right, where the bar has it, so the popup fits. */
function dock(canvasElement: HTMLElement): void {
  canvasElement.style.display = "flex";
  canvasElement.style.alignItems = "flex-end";
  canvasElement.style.justifyContent = "flex-end";
  canvasElement.style.height = "100vh";
  canvasElement.style.padding = "1rem";
  canvasElement.style.background = "var(--color-base-200)";
}

// Connected and idle: as quiet as "Project Saved" always was.
export const ConnectedIdle: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const cell = await canvas.findByTestId("net-activity");
    await expect(cell).toHaveTextContent("Project Saved");
    await expect(
      canvas.getByRole("button", { name: "Connection: Live" }),
    ).toBeInTheDocument();
  },
};

// A save in flight shows the REST label, as before.
export const Uploading: Story = {
  args: {
    activity: {
      ...idle,
      count: 1,
      label: "Uploading…",
      visible: true,
      requests: [{ label: "Uploading…", since: NOW - 800 }],
    },
  },
  play: async ({ canvasElement }) => {
    const cell = await within(canvasElement).findByTestId("net-activity");
    await expect(cell).toHaveTextContent("Uploading…");
  },
};

// Before the pill shows, a save on its way must not read as saved.
export const Saving: Story = {
  tags: ["no-vrt"],
  args: {
    activity: {
      ...idle,
      count: 1,
      label: "Uploading…",
      saving: true,
      requests: [{ label: "Uploading…", since: NOW - 100 }],
    },
  },
  play: async ({ canvasElement }) => {
    const cell = await within(canvasElement).findByTestId("net-activity");
    await expect(cell).toHaveTextContent("Saving…");
  },
};

// A save the server did not take stays visible, also in the popup.
export const NotSaved: Story = {
  tags: ["no-vrt"],
  args: {
    unsaved: true,
    activity: {
      ...idle,
      lastFailure: { label: "Uploading…", status: 500, at: NOW - 30_000 },
    },
  },
  play: async ({ canvasElement }) => {
    dock(canvasElement);
    const canvas = within(canvasElement);
    await expect(await canvas.findByTestId("net-activity")).toHaveTextContent(
      "Not saved",
    );
    await userEvent.click(
      canvas.getByRole("button", { name: "Connection: Live" }),
    );
    const details = await canvas.findByTestId("net-status-details");
    await waitFor(() => expect(details).toBeVisible());
    await expect(details).toHaveTextContent(
      "The server did not save your last edits.",
    );
    await expect(details).toHaveTextContent("Uploading (500), 30 s ago");
  },
};

// The socket dropped: visible at a glance, and it outranks a REST label.
export const Reconnecting: Story = {
  args: {
    live: reconnecting,
    activity: { ...idle, count: 1, label: "Syncing…", visible: true },
  },
  play: async ({ canvasElement }) => {
    const cell = await within(canvasElement).findByTestId("net-activity");
    await expect(cell).toHaveTextContent("Reconnecting…");
    await expect(cell).toHaveAttribute("data-state", "reconnecting");
  },
};

export const Disconnected: Story = {
  args: {
    live: { ...connected, state: "off", projects: [], since: NOW - 6 * 60_000 },
  },
  play: async ({ canvasElement }) => {
    const cell = await within(canvasElement).findByTestId("net-activity");
    await expect(cell).toHaveTextContent("Disconnected");
  },
};

// The details popup while reconnecting: when it went down, what it
// follows, the attempt and next try, Reconnect now, the requests in flight
// and the last failure.
export const DetailsOpen: Story = {
  args: {
    live: reconnecting,
    activity: {
      ...idle,
      requests: [{ label: "Uploading…", since: NOW - 2_000 }],
      lastFailure: { label: "Syncing…", status: null, at: NOW - 30_000 },
    },
    onReconnect: fn(),
  },
  play: async ({ canvasElement, args }) => {
    dock(canvasElement);
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: "Connection: Reconnecting…" }),
    );
    const details = await canvas.findByTestId("net-status-details");
    // daisyUI fades the popup in, so wait for it.
    await waitFor(() => expect(details).toBeVisible());
    await expect(details).toHaveTextContent("Live updates: Reconnecting…");
    await expect(details).toHaveTextContent("40 s ago");
    await expect(details).toHaveTextContent("ada/drone");
    await expect(
      within(details).getByTestId("net-status-attempt"),
    ).toHaveTextContent("3, next in 4 s");
    await expect(
      within(details).getByTestId("net-status-requests"),
    ).toHaveTextContent("Uploading…");
    await expect(
      within(details).getByTestId("net-status-failure"),
    ).toHaveTextContent("Syncing (no answer), 30 s ago");
    const reconnect = within(details).getByRole("button", {
      name: "Reconnect now",
    });
    await userEvent.click(reconnect);
    await expect(args.onReconnect).toHaveBeenCalledOnce();
  },
};

// Connected, the popup has nothing to fix: no Reconnect now.
export const DetailsConnected: Story = {
  tags: ["no-vrt"],
  play: async ({ canvasElement }) => {
    dock(canvasElement);
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: "Connection: Live" }),
    );
    const details = await canvas.findByTestId("net-status-details");
    await waitFor(() => expect(details).toBeVisible());
    await expect(details).toHaveTextContent("12 s ago");
    await expect(details).toHaveTextContent("None in flight.");
    await expect(
      within(details).queryByRole("button", { name: "Reconnect now" }),
    ).not.toBeInTheDocument();
  },
};

// The cell keeps one width, whatever it says.
export const OneWidth: Story = {
  tags: ["no-vrt"],
  play: async ({ canvasElement }) => {
    const syncing = { ...idle, count: 1, label: "Syncing…", visible: true };
    const states = [
      { activity: idle },
      { activity: syncing },
      { activity: { ...syncing, error: "Project update failed" } },
      { activity: idle, unsaved: true },
      { activity: idle, live: reconnecting },
      { activity: idle, live: { ...connected, state: "off" as const } },
    ];
    const widths = states.map((props) => {
      const target = canvasElement.appendChild(document.createElement("div"));
      const view = mount(NetStatus, {
        target,
        props: { live: connected, now: NOW, ...props },
      });
      const width = within(target).getByRole("button").offsetWidth;
      void unmount(view);
      target.remove();
      return width;
    });
    await expect(new Set(widths).size).toBe(1);
  },
};

// Browser-only mode: no connection, no popup.
export const BrowserOnly: Story = {
  tags: ["no-vrt"],
  args: { live: null },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByTestId("net-activity")).toHaveTextContent(
      "Project Saved",
    );
    await expect(canvas.queryByTestId("net-status")).not.toBeInTheDocument();
  },
};
