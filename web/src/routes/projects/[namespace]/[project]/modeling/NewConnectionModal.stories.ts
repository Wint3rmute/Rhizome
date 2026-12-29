import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import type { ModelMutationOp } from "../../../../../history/applyMutation";
import type { ProtocolData } from "../../../../../modelView";
import NewConnectionModal from "./NewConnectionModal.svelte";
import type { NewConnectionRequest } from "./newConnection";

function protocol(
  label: string,
  roles: string[],
  full_name = "",
): ProtocolData {
  return {
    label,
    full_name,
    tags: [],
    roles,
    leaf: false,
    encapsulates: [],
    messages: [],
  };
}

const protocols: ProtocolData[] = [
  protocol("can", ["peer"], "Controller Area Network"),
  protocol("spi", ["provider", "consumer"], "Serial Peripheral Interface"),
  protocol("uart", []),
];

// Two siblings of one system: the plain case the dialog is built for.
const siblings: NewConnectionRequest = {
  scopePath: "quadcopter",
  from: {
    key: "quadcopter/battery",
    label: "battery",
    component: "battery",
    definition: "battery",
    portLabels: [],
  },
  to: {
    key: "quadcopter/flight-controller",
    label: "flight-controller",
    component: "flight-controller",
    definition: "flight-controller",
    portLabels: [],
  },
};

// The listed protocol option containing `text`.
async function protocolOption(
  root: HTMLElement,
  text: string,
): Promise<HTMLElement> {
  const options = await within(root).findAllByTestId(
    "new-connection-protocol-option",
  );
  const found = options.find((option) => option.textContent.includes(text));
  if (found === undefined) throw new Error(`no protocol option “${text}”`);
  return found;
}

// Where the preview's arrowheads point: at the box the connection starts
// from, or at the one it runs to. The second box starts at x 420.
function heads(root: HTMLElement): ("from" | "to")[] {
  const preview = within(root).getByTestId("new-connection-preview");
  return [...preview.querySelectorAll(".diagram-edge-head")].map((head) => {
    const xs = (head.getAttribute("points") ?? "")
      .trim()
      .split(/\s+/)
      .map((point) => Number(point.split(",")[0]));
    const middle = xs.reduce((sum, x) => sum + x, 0) / xs.length;
    return middle < 310 ? "from" : "to";
  });
}

const oncreate = fn<(op: ModelMutationOp) => void>();
// What the dialog handed over on its last Create.
const created = () => oncreate.mock.lastCall?.[0];

const meta = {
  title: "Diagrams/NewConnectionModal",
  component: NewConnectionModal,
  args: {
    request: siblings,
    protocols,
    protocolUsage: new Map([["spi", 4]]),
    takenConnectionLabels: ["gps-link"],
    oncreate,
    onclose: fn(),
  },
} satisfies Meta<typeof NewConnectionModal>;

export default meta;

type Story = StoryObj<typeof meta>;

// Everything prefilled: Enter creates with these.
export const Default: Story = {
  play: async ({ canvasElement }) => {
    const modal = within(canvasElement);
    const preview = within(await modal.findByTestId("new-connection-preview"));
    // Named as the connection will be, with one arrowhead as on the canvas.
    await expect(
      await preview.findByTestId("diagram-connection-label"),
    ).toHaveTextContent("battery-to-flight-controller");
    await waitFor(() => expect(heads(canvasElement)).toEqual(["to"]));
  },
};

// Two peers talk both ways: two arrowheads, as on the canvas.
export const PeersPointBothWays: Story = {
  tags: ["no-vrt"],
  play: async ({ canvasElement }) => {
    const modal = within(canvasElement);
    await userEvent.click(await modal.findByTestId("new-connection-protocol"));
    await userEvent.click(await protocolOption(canvasElement, "can"));
    await waitFor(() =>
      expect(heads(canvasElement).sort()).toEqual(["from", "to"]),
    );
  },
};

// Dragged from a consumer to a provider that both exist: the arrow points
// from the provider to the consumer, whatever way it was dragged.
export const ExistingPortsKeepTheirRoles: Story = {
  tags: ["no-vrt"],
  args: {
    request: {
      ...siblings,
      from: {
        ...siblings.from,
        portLabels: ["power-in"],
        existingPort: "power-in",
        existingPortRole: "consumer",
      },
      to: {
        ...siblings.to,
        portLabels: ["power-out"],
        existingPort: "power-out",
        existingPortRole: "provider",
      },
    },
  },
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(heads(canvasElement)).toEqual(["from"]));
  },
};

export const ProtocolPicker: Story = {
  play: async ({ canvasElement }) => {
    const modal = within(canvasElement);
    await userEvent.click(await modal.findByTestId("new-connection-protocol"));
    // Used protocols come first.
    const options = await modal.findAllByTestId(
      "new-connection-protocol-option",
    );
    await expect(options[0]).toHaveTextContent("spi");
  },
};

export const ProtocolWithRoles: Story = {
  play: async ({ canvasElement }) => {
    const modal = within(canvasElement);
    await userEvent.click(await modal.findByTestId("new-connection-protocol"));
    await userEvent.click(await protocolOption(canvasElement, "spi"));
    await expect(modal.getByTestId("new-connection-from-role")).toHaveValue(
      "provider",
    );
    await expect(modal.getByTestId("new-connection-to-role")).toHaveValue(
      "consumer",
    );
  },
};

// Create hands over both new ports with the protocol and the roles picked.
export const CreatesWithRoles: Story = {
  tags: ["no-vrt"],
  play: async ({ args, canvasElement }) => {
    const modal = within(canvasElement);
    await userEvent.click(await modal.findByTestId("new-connection-protocol"));
    await userEvent.click(await protocolOption(canvasElement, "spi"));
    await expect(modal.getByTestId("new-connection-from-role")).toHaveValue(
      "provider",
    );
    await expect(modal.getByTestId("new-connection-to-role")).toHaveValue(
      "consumer",
    );
    await userEvent.selectOptions(
      modal.getByTestId("new-connection-from-role"),
      "consumer",
    );
    await userEvent.selectOptions(
      modal.getByTestId("new-connection-to-role"),
      "provider",
    );
    await userEvent.click(modal.getByTestId("new-connection-create"));
    await expect(args.oncreate).toHaveBeenCalledWith({
      kind: "connect_components",
      scopePath: "quadcopter",
      label: "battery-to-flight-controller",
      from: {
        component: "battery",
        port: {
          new: {
            label: "link-flight-controller",
            external: false,
            required: true,
            protocol: "spi",
            role: "consumer",
          },
        },
      },
      to: {
        component: "flight-controller",
        port: {
          new: {
            label: "link-battery",
            external: false,
            required: true,
            protocol: "spi",
            role: "provider",
          },
        },
      },
    });
  },
};

export const NewProtocol: Story = {
  tags: ["no-vrt"],
  play: async ({ canvasElement }) => {
    const modal = within(canvasElement);
    await userEvent.type(
      await modal.findByTestId("new-connection-protocol"),
      "mqtt",
    );
    await userEvent.click(
      await protocolOption(canvasElement, "Create protocol"),
    );
    await expect(
      modal.getByTestId("new-connection-protocol-hint"),
    ).toHaveTextContent("will be created");
    const role = modal.getByTestId("new-connection-from-role");
    await expect(role).toBeDisabled();
    await expect(role).toHaveTextContent("No roles defined");
    await userEvent.click(modal.getByTestId("new-connection-create"));
    await expect(created()).toMatchObject({
      createProtocol: "mqtt",
      from: { port: { new: { protocol: "mqtt" } } },
      to: { port: { new: { protocol: "mqtt" } } },
    });
  },
};

export const RoleWithoutProtocol: Story = {
  tags: ["no-vrt"],
  play: async ({ canvasElement }) => {
    const modal = within(canvasElement);
    await userEvent.type(
      await modal.findByTestId("new-connection-from-role"),
      "master",
    );
    await userEvent.click(modal.getByTestId("new-connection-create"));
    await expect(created()).toMatchObject({
      from: { port: { new: { role: "master" } } },
    });
  },
};

// The protocol list opens on focus and answers the keyboard: Enter picks an
// option instead of creating, and Escape closes the list before the dialog.
export const ProtocolKeyboard: Story = {
  tags: ["no-vrt"],
  play: async ({ args, canvasElement }) => {
    const modal = within(canvasElement);
    const list = () => modal.queryByTestId("new-connection-protocol-list");
    const protocol = await modal.findByTestId("new-connection-protocol");
    protocol.focus();
    await waitFor(() => expect(list()).toBeVisible());
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect(protocol).toHaveValue("spi");
    await expect(args.oncreate).not.toHaveBeenCalled();

    await userEvent.keyboard("{ArrowDown}");
    await waitFor(() => expect(list()).toBeVisible());
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(list()).toBeNull());
    await expect(args.onclose).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
    await expect(args.onclose).toHaveBeenCalled();
  },
};

// The drag began on a port dot, so that end keeps its port.
export const ExistingPortEnd: Story = {
  tags: ["no-vrt"],
  args: {
    request: {
      ...siblings,
      from: {
        ...siblings.from,
        portLabels: ["power-out"],
        existingPort: "power-out",
      },
    },
  },
};

// A component nested in another: the breadcrumb says which one, and the
// port is a boundary port because the connection leaves its parent.
export const NestedEndpoint: Story = {
  tags: ["no-vrt"],
  args: {
    request: {
      ...siblings,
      from: {
        key: "quadcopter/flight-controller/mcu",
        label: "mcu",
        component: "flight-controller/mcu",
        definition: "mcu",
        portLabels: [],
      },
      to: {
        key: "quadcopter/gps",
        label: "gps",
        component: "gps",
        definition: "gps",
        portLabels: [],
      },
    },
  },
  play: async ({ canvasElement }) => {
    const modal = within(canvasElement);
    await expect(
      await modal.findByTestId("new-connection-from-external"),
    ).toBeChecked();
    await expect(
      modal.getByTestId("new-connection-to-external"),
    ).not.toBeChecked();
  },
};

export const TakenName: Story = {
  play: async ({ canvasElement }) => {
    const modal = within(canvasElement);
    const name = await modal.findByTestId("new-connection-name");
    await userEvent.clear(name);
    await userEvent.type(name, "gps-link");
    await expect(modal.getByTestId("new-connection-problem")).toHaveTextContent(
      "already exists",
    );
    await expect(modal.getByTestId("new-connection-create")).toBeDisabled();
  },
};

// Dragging from the scope's own port dot into a child: the dialog switches to
// the delegation variant — the outer port inherits its type, so it offers no
// protocol or role fields, and the untyped preview draws no arrowhead.
export const DelegationVariant: Story = {
  tags: ["no-vrt"],
  args: {
    request: {
      scopePath: "demo/weather-service",
      from: {
        key: "demo/weather-service",
        label: "weather-service",
        component: "",
        definition: "weather-service",
        portLabels: ["api"],
        existingPort: "api",
      },
      to: {
        key: "demo/weather-service/proxy",
        label: "proxy",
        component: "proxy",
        definition: "reverse-proxy",
        portLabels: ["http"],
      },
    },
  },
  play: async ({ canvasElement }) => {
    const modal = within(canvasElement);
    await expect(
      modal.getByTestId("new-connection-delegation"),
    ).toHaveTextContent(/delegates inward/i);
    // The outer end inherits: no protocol or role fields of its own.
    await expect(modal.queryByTestId("new-connection-from-role")).toBeNull();
    await expect(
      modal.getAllByText(/inherits its type/i).length,
    ).toBeGreaterThan(0);
    // The inner end still takes a protocol and role.
    await expect(
      modal.getByTestId("new-connection-to-role"),
    ).toBeInTheDocument();
    // No arrowhead on the untyped preview: the inner role is still blank.
    await waitFor(() =>
      expect(
        within(canvasElement)
          .getByTestId("new-connection-preview")
          .querySelectorAll("[data-testid=diagram-edge]"),
      ).toHaveLength(1),
    );
    await expect(heads(canvasElement)).toEqual([]);
  },
};

// Delegation with a brand-new outer port: external is forced on (a proxy
// must be a boundary), the role field is replaced by the inherits note.
export const DelegationNewOuter: Story = {
  tags: ["no-vrt"],
  args: {
    request: {
      scopePath: "demo/weather-service",
      from: {
        key: "demo/weather-service",
        label: "weather-service",
        component: "",
        definition: "weather-service",
        portLabels: [],
      },
      to: {
        key: "demo/weather-service/proxy",
        label: "proxy",
        component: "proxy",
        definition: "reverse-proxy",
        portLabels: ["http"],
      },
    },
  },
  play: async ({ canvasElement }) => {
    const modal = within(canvasElement);
    await expect(
      modal.getByTestId("new-connection-delegation"),
    ).toBeInTheDocument();
    await expect(modal.queryByTestId("new-connection-from-role")).toBeNull();
    const external = modal.getByTestId("new-connection-from-external");
    await expect(external).toBeChecked();
    await expect(external).toBeDisabled();
  },
};

// Conversion: the outer already declares a type, so creating the delegation
// moves it inward — the banner names the moved protocol and Create stays enabled.
export const DelegationConvertOuter: Story = {
  tags: ["no-vrt"],
  args: {
    protocols: [...protocols, protocol("https", [], "HTTPS")],
    request: {
      scopePath: "demo/ovh",
      from: {
        key: "demo/ovh",
        label: "ovh",
        component: "",
        definition: "ovh",
        portLabels: ["https"],
        existingPort: "https",
        existingPortProtocol: "https",
        existingPortExternal: true,
        existingPortExplicit: true,
      },
      to: {
        key: "demo/ovh/Caddy",
        label: "Caddy",
        component: "Caddy",
        definition: "caddy",
        portLabels: [],
      },
    },
  },
  play: async ({ canvasElement }) => {
    const modal = within(canvasElement);
    await expect(
      modal.getByTestId("new-connection-delegation"),
    ).toHaveTextContent(/moves.*https.*inward/i);
    await expect(modal.getByTestId("new-connection-create")).toBeEnabled();
  },
};

// Conversion with a private outer: the banner also notes `external = true`
// will be set, so the whole proxy is built in the one popup.
export const DelegationConvertPrivateOuter: Story = {
  args: {
    protocols: [...protocols, protocol("sig", [], "Signal")],
    request: {
      scopePath: "demo/b",
      from: {
        key: "demo/b",
        label: "b",
        component: "",
        definition: "b",
        portLabels: ["link-a"],
        existingPort: "link-a",
        existingPortProtocol: "sig",
        existingPortExternal: false,
        existingPortExplicit: true,
      },
      to: {
        key: "demo/b/c",
        label: "c",
        component: "c",
        definition: "c",
        portLabels: [],
      },
    },
  },
  play: async ({ canvasElement }) => {
    const modal = within(canvasElement);
    await expect(
      modal.getByTestId("new-connection-external-note"),
    ).toHaveTextContent(/external = true.*link-a.*only external ports/i);
    await expect(modal.getByTestId("new-connection-create")).toBeEnabled();
  },
};
