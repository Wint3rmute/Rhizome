import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, fn, userEvent, within } from "storybook/test";
import type {
  ConnectionData,
  PortData,
  ProtocolData,
} from "../../../../../modelView";
import ConnectionInspector from "./ConnectionInspector.svelte";

const httpRequest: ConnectionData = {
  ref: { scopePath: "banking", label: "http-request" },
  from: "banking/bank-a",
  to: "banking/bank-b",
  full_name: "HTTP request",
  tags: [],
  level: 0,
  from_port: "web",
  to_port: "web",
  protocol: "https",
  realized_by: [],
  complete: true,
};

const fundTransfer: ConnectionData = {
  ref: { scopePath: "banking", label: "fund-transfer" },
  from: "banking/bank-a",
  to: "banking/bank-b",
  full_name: "Fund transfer",
  tags: ["payments"],
  level: 1,
  from_port: "pay",
  to_port: "pay",
  protocol: "payment",
  realized_by: [{ scopePath: "banking", label: "http-request" }],
  complete: true,
};

// The same transfer through a gateway, hop by hop. The first hop is done; the
// second one still needs a connection that realizes it.
const toGateway: ConnectionData = {
  ...httpRequest,
  ref: { scopePath: "banking", label: "to-gateway" },
  to: "banking/gateway",
  to_port: "in",
  full_name: "",
};

const fromGateway: ConnectionData = {
  ...httpRequest,
  ref: { scopePath: "banking", label: "from-gateway" },
  from: "banking/gateway",
  from_port: "out",
  full_name: "Hand-over to the other bank",
  protocol: "rest",
  complete: false,
};

const payment: ProtocolData = {
  label: "payment",
  full_name: "Payment message",
  tags: [],
  roles: [],
  leaf: false,
  encapsulates: [],
  messages: [],
};

/** The `pay` port both banks declare, plus a second one to rename around. */
const bankPorts: PortData[] = [
  {
    label: "pay",
    protocol: "payment",
    role: "peer",
    external: false,
    required: true,
  },
  { label: "web", protocol: "https", role: "provider", required: true },
];

const noop = () => {};

const meta = {
  title: "Diagrams/ConnectionInspector",
  component: ConnectionInspector,
  args: {
    projectId: "local/bank-demo",
    connection: fundTransfer,
    fromLabel: "bank-a",
    toLabel: "bank-b",
    fromIcon: "server",
    toIcon: "server",
    fromPorts: bankPorts,
    toPorts: bankPorts,
    onupdateport: noop,
    onrenameport: noop,
    sharedWithCopies: false,
    protocol: payment,
    protocolReason: undefined,
    protocolUsage: { connections: 1, ports: 2 },
    connections: [fundTransfer, httpRequest],
    candidates: [],
    shownLabels: ["fund-transfer", "http-request"],
    onupdate: noop,
    onrename: noop,
    onreverse: noop,
    onselect: noop,
    ondelete: noop,
  },
  // The narrowest preset without a sideways scroll: the inspector lives in a
  // side pane.
  globals: {
    viewport: { value: "mobile2" },
  },
} satisfies Meta<typeof ConnectionInspector>;

export default meta;

type Story = StoryObj<typeof meta>;

/** A connection with no realization yet: the candidate select is offered. */
export const Default: Story = {
  args: {
    connection: { ...fundTransfer, realized_by: [], complete: false },
    candidates: [{ connection: httpRequest, fit: "completes_route" }],
  },
};

/**
 * One hop is missing its own realization: the inspector names the blocker and
 * its row says what is missing. A closed row holds only the name, the state and
 * what the hop links; opening one closes the other.
 */
export const Incomplete: Story = {
  args: {
    connection: {
      ...fundTransfer,
      complete: false,
      blocking: fromGateway.ref,
      realized_by: [toGateway.ref, fromGateway.ref],
    },
    connections: [fundTransfer, toGateway, fromGateway],
    shownLabels: ["fund-transfer", "from-gateway"],
    onselect: fn(),
    onupdate: fn(),
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByTestId("realization-status")).toHaveTextContent(
      /^Incomplete$/,
    );
    const [first, second] = canvas.getAllByTestId("realized-by-row");
    if (!first || !second) throw new Error("expected a row for each hop");

    await expect(first).toHaveTextContent(
      "Complete to-gateway bank-a → gateway",
    );
    await expect(within(first).getByText("https")).not.toBeVisible();
    await userEvent.click(within(first).getByText("to-gateway"));
    await expect(within(first).getByText("https")).toBeVisible();
    await expect(first).toHaveTextContent("Ports web → in");
    // The open view does not draw this hop.
    await expect(
      within(first).queryByRole("button", { name: "Show on canvas" }),
    ).toBeNull();
    await expect(within(first).getByText("Not in this view")).toBeVisible();

    await userEvent.click(within(second).getByText("from-gateway"));
    await expect(within(first).getByText("https")).not.toBeVisible();
    await expect(
      within(second).getByText("Hand-over to the other bank"),
    ).toBeVisible();
    await expect(within(second).getByText("nothing yet")).toBeVisible();

    await userEvent.click(
      within(second).getByRole("button", { name: "Show on canvas" }),
    );
    await expect(args.onselect).toHaveBeenCalledWith(fromGateway.ref);
    await userEvent.click(
      within(second).getByRole("button", {
        name: "Remove realization from-gateway",
      }),
    );
    await expect(args.onupdate).toHaveBeenCalledWith({
      realized_by: [toGateway.ref],
    });
    // Keep the focus ring of that click out of the screenshot.
    (document.activeElement as HTMLElement | null)?.blur();
  },
};

/** The endpoints share no defined protocol, so the panel says why instead of showing empty fields. */
export const UndefinedProtocol: Story = {
  tags: ["no-vrt"],
  args: {
    connection: { ...httpRequest, protocol: undefined },
    protocol: undefined,
    protocolReason: "The ports use different protocols (https and i2c).",
    protocolUsage: undefined,
  },
};

/**
 * Renaming to a name another connection already uses: the field says why
 * inline and nothing is sent to the model. Escape puts the current name back.
 */
export const NameTaken: Story = {
  args: {
    onrename: fn(),
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const name = canvas.getByLabelText("Connection name");
    await userEvent.clear(name);
    await userEvent.type(name, "http-request{Enter}");
    await expect(
      await canvas.findByTestId("connection-name-error"),
    ).toHaveTextContent("already exists");
    await expect(name).toHaveAttribute("aria-invalid", "true");
    await expect(args.onrename).not.toHaveBeenCalled();
  },
};

/** A free name is sent once, trimmed; Escape cancels an edit. */
export const Rename: Story = {
  tags: ["no-vrt"],
  args: {
    onrename: fn(),
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const name = canvas.getByLabelText("Connection name");
    await userEvent.clear(name);
    await userEvent.type(name, "draft{Escape}");
    await expect(name).toHaveValue("fund-transfer");
    await userEvent.clear(name);
    await userEvent.type(name, " wire-transfer {Enter}");
    await expect(args.onrename).toHaveBeenCalledTimes(1);
    await expect(args.onrename).toHaveBeenCalledWith("wire-transfer");
  },
};

/** "Reverse direction" asks once to swap the connection's From and To. */
export const ReverseDirection: Story = {
  tags: ["no-vrt"],
  args: {
    onreverse: fn(),
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: "Reverse direction" }),
    );
    await expect(args.onreverse).toHaveBeenCalledTimes(1);
  },
};

/**
 * Each end shows its component and the port the connection ends on, in the
 * node inspector's port editor. Edits go to that end's component; the port
 * cannot be deleted while this connection ends on it.
 */
export const EditEndpointPorts: Story = {
  tags: ["no-vrt"],
  args: {
    onupdate: fn(),
    onupdateport: fn(),
    onrenameport: fn(),
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const from = within(canvas.getByTestId("connection-from"));
    const to = within(canvas.getByTestId("connection-to"));
    await expect(
      canvas.getByTestId("connection-from-component"),
    ).toHaveTextContent("bank-a");
    await expect(
      canvas.getByTestId("connection-to-component"),
    ).toHaveTextContent("bank-b");
    await userEvent.selectOptions(from.getByLabelText("From port"), "web");
    await expect(args.onupdate).toHaveBeenCalledWith({
      from_port: { existing: "web" },
    });
    await expect(args.onrenameport).not.toHaveBeenCalled();
    await expect(args.onupdateport).not.toHaveBeenCalled();
    await userEvent.click(from.getByText("Edit port properties"));
    await userEvent.click(to.getByText("Edit port properties"));
    // Only the port the connection ends on, not every port of the component.
    await expect(from.getAllByLabelText("Port name")).toHaveLength(1);
    await expect(from.getByLabelText("Port name")).toHaveValue("pay");

    await userEvent.selectOptions(to.getByLabelText("Role"), "consumer");
    await expect(args.onupdateport).toHaveBeenCalledWith("to", "pay", {
      role: "consumer",
    });
    await userEvent.click(from.getByLabelText("External (Boundary)"));
    await expect(args.onupdateport).toHaveBeenCalledWith("from", "pay", {
      external: true,
    });
    const protocol = to.getByLabelText("Protocol");
    await userEvent.clear(protocol);
    await userEvent.type(protocol, "ach{Tab}");
    await expect(args.onupdateport).toHaveBeenCalledWith("to", "pay", {
      protocol: "ach",
    });

    // A name the component's other port has is refused inline.
    const name = from.getByLabelText("Port name");
    await userEvent.clear(name);
    await userEvent.type(name, "web{Enter}");
    await expect(from.getByTestId("port-name-error")).toHaveTextContent(
      "already exists",
    );
    await expect(args.onrenameport).not.toHaveBeenCalled();
    await userEvent.clear(name);
    await userEvent.type(name, "settle{Enter}");
    await expect(args.onrenameport).toHaveBeenCalledWith(
      "from",
      "pay",
      "settle",
    );

    await expect(
      from.queryByRole("button", { name: "Delete port" }),
    ).toBeNull();
  },
};

/**
 * Locked by someone else: every editing control is disabled, while
 * navigation ("Show on canvas", the protocol link) stays live.
 */
export const Readonly: Story = {
  tags: ["no-vrt"],
  args: {
    readonly: true,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // Values still readable...
    await expect(canvas.getByDisplayValue("Fund transfer")).toBeTruthy();
    // ...but nothing editable.
    await expect(canvas.getByLabelText(/full name/i)).toBeDisabled();
    await expect(canvas.getByLabelText("Connection name")).toBeDisabled();
    await expect(canvas.getByLabelText(/tags/i)).toBeDisabled();
    await expect(canvas.getByLabelText(/^level$/i)).toBeDisabled();
    await userEvent.click(canvas.getByText("http-request"));
    await expect(
      canvas.getByRole("button", { name: /remove realization/i }),
    ).toBeDisabled();
    await expect(
      canvas.getByRole("button", { name: "Delete connection" }),
    ).toBeDisabled();
    await expect(
      canvas.getByRole("button", { name: "Reverse direction" }),
    ).toBeDisabled();
    await expect(canvas.getByLabelText(/add realization/i)).toBeDisabled();
    await expect(canvas.getByLabelText("From port")).toBeDisabled();
    for (const name of canvas.getAllByLabelText("Port name")) {
      await expect(name).toBeDisabled();
    }
    for (const protocol of canvas.getAllByLabelText("Protocol")) {
      await expect(protocol).toBeDisabled();
    }
    // ...while jumping to a realization still works.
    await expect(
      canvas.getByRole("button", { name: "Show on canvas" }),
    ).toBeEnabled();
    await expect(
      canvas.getByRole("link", { name: /edit protocol/i }),
    ).toBeInTheDocument();
  },
};

/**
 * The split itself: protocol and connection attributes in their own panels,
 * each heading naming the file it writes to, on hover. There is no
 * view-level section: routing follows the port dots on the canvas.
 */
export const AttributeScopes: Story = {
  // VRT duplicate of Default (byte-identical baselines): sharedWithCopies
  // only changes hover tooltips. Play still runs in vitest.
  tags: ["no-vrt"],
  args: {
    connection: { ...fundTransfer, realized_by: [] },
    candidates: [{ connection: httpRequest, fit: "completes_route" }],
    sharedWithCopies: true,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const protocol = await canvas.findByTestId("protocol-attributes");
    const connection = await canvas.findByTestId("connection-attributes");

    // The protocol panel is read-only: nothing editable inside it.
    await expect(within(protocol).queryByRole("textbox")).toBeNull();
    await expect(within(protocol).queryByRole("spinbutton")).toBeNull();
    await expect(within(protocol).getByText("Payment message")).toBeTruthy();
    // "Edit protocol" opens the protocol in the Inventory, not in this panel.
    await expect(
      within(protocol).getByTestId("edit-protocol-link"),
    ).toHaveAttribute(
      "href",
      expect.stringContaining("/inventory?tab=protocols&protocol=payment"),
    );

    // The connection panel holds the editable fields and the realization.
    await expect(
      within(connection).getByLabelText(/^full name$/i),
    ).toBeTruthy();
    await expect(within(connection).getByLabelText(/^level$/i)).toBeTruthy();
    await expect(within(connection).queryByText("Text alignment")).toBeNull();

    // No view-level routing section remains.
    await expect(canvas.queryByTestId("view-attributes")).toBeNull();

    await expect(
      within(protocol).getByTestId("protocol-attributes-heading"),
    ).toHaveAttribute("data-tip", expect.stringContaining("main.hcl"));
    await expect(
      within(connection).getByTestId("connection-attributes-heading"),
    ).toHaveAttribute("data-tip", expect.stringContaining("main.hcl"));
    await expect(
      within(connection).getByTestId("connection-attributes-heading"),
    ).toHaveAttribute("data-tip", expect.stringContaining("copies"));
  },
};

/**
 * A delegation edge: badged as Delegation with no direction language, and the
 * realization panel explains itself instead of offering an add-realization
 * picker (delegation edges never take `realized_by`).
 */
export const Delegation: Story = {
  tags: ["no-vrt"],
  args: {
    connection: {
      ref: { scopePath: "app/weather-service", label: "api-delegation" },
      from: "app/weather-service",
      to: "app/weather-service/reverse-proxy",
      full_name: "Boundary forwards to the reverse proxy",
      tags: [],
      level: 2,
      from_port: "api",
      to_port: "http",
      protocol: "rest",
      realized_by: [],
      complete: true,
      isDelegation: true,
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Delegation")).toBeTruthy();
    await expect(canvas.getByTestId("delegation-note")).toBeTruthy();
    await expect(canvas.queryByLabelText(/add realization/i)).toBeNull();
  },
};
