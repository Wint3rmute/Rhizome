import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, fn, userEvent, within } from "storybook/test";
import DeleteConnectionModal from "./DeleteConnectionModal.svelte";
import type { DeleteConnectionRequest } from "./deleteConnection";

const siblings: DeleteConnectionRequest = {
  label: "fc-power",
  from: { component: "battery", port: "power-out" },
  to: { component: "flight-controller", port: "power-in" },
  removablePorts: [
    { definition: "battery", port: "power-out", component: "battery" },
    {
      definition: "flight-controller",
      port: "power-in",
      component: "flight-controller",
    },
  ],
  keptPorts: [],
};

// The connection's battery port is also used by another connection.
const sharedPort: DeleteConnectionRequest = {
  ...siblings,
  removablePorts: [
    {
      definition: "flight-controller",
      port: "power-in",
      component: "flight-controller",
    },
  ],
  keptPorts: [
    {
      definition: "battery",
      port: "power-out",
      component: "battery",
      usedBy: ["battery-telemetry"],
    },
  ],
};

const meta = {
  title: "Diagrams/DeleteConnectionModal",
  component: DeleteConnectionModal,
  args: {
    request: siblings,
    onconfirm: fn(),
    onclose: fn(),
  },
} satisfies Meta<typeof DeleteConnectionModal>;

export default meta;

type Story = StoryObj<typeof meta>;

// Unchecked by default: only the connection goes.
export const Default: Story = {
  tags: ["no-vrt"],
  play: async ({ canvasElement }) => {
    const modal = within(canvasElement);
    await expect(
      await modal.findByTestId("delete-connection-remove-ports"),
    ).not.toBeChecked();
    await expect(
      modal.getAllByTestId("delete-connection-port")[0],
    ).toHaveTextContent("Keep");
  },
};

export const PortCleanup: Story = {
  tags: ["no-vrt"],
  play: async ({ canvasElement }) => {
    const modal = within(canvasElement);
    await userEvent.click(
      await modal.findByTestId("delete-connection-remove-ports"),
    );
    await expect(
      modal.getAllByTestId("delete-connection-port")[0],
    ).toHaveTextContent("Will be removed");
  },
};

// A single removable port can be selected while the other stays.
export const SelectivePort: Story = {
  tags: ["no-vrt"],
  play: async ({ args, canvasElement }) => {
    const modal = within(canvasElement);
    const boxes = await modal.findAllByTestId(
      "delete-connection-port-checkbox",
    );
    const first = boxes[0];
    if (first === undefined) throw new Error("expected a port checkbox");
    await userEvent.click(first);
    await expect(
      modal.getAllByTestId("delete-connection-port")[0],
    ).toHaveTextContent("Will be removed");
    await expect(
      modal.getAllByTestId("delete-connection-port")[1],
    ).toHaveTextContent("Keep");
    await userEvent.click(modal.getByTestId("delete-connection-confirm"));
    await expect(args.onconfirm).toHaveBeenCalledWith(["battery/power-out"]);
  },
};

// A port another connection uses: it stays while the selected unshared port
// goes, and the dialog says which is which.
export const SharedPort: Story = {
  tags: ["vrt-netrunner"],
  args: { request: sharedPort },
  play: async ({ canvasElement }) => {
    const modal = within(canvasElement);
    await expect(
      await modal.findByTestId("delete-connection-kept-port"),
    ).toHaveTextContent("Used by battery-telemetry");
    await userEvent.click(
      await modal.findByTestId("delete-connection-port-checkbox"),
    );
    // The note sits below the fold in a short canvas; its presence and
    // wording matter, not its scroll position.
    await expect(
      await modal.findByTestId("delete-connection-port-conflict"),
    ).toHaveTextContent("Only power-in will be removed, as power-out");
  },
};

// With the shared port kept, Delete hands over only the other one.
export const SharedPortConfirm: Story = {
  tags: ["no-vrt"],
  args: { request: sharedPort },
  play: async ({ args, canvasElement }) => {
    const modal = within(canvasElement);
    await userEvent.click(
      await modal.findByTestId("delete-connection-remove-ports"),
    );
    // The note sits below the fold in a short canvas; its presence and
    // wording matter, not its scroll position.
    const conflict = await modal.findByTestId(
      "delete-connection-port-conflict",
    );
    await expect(conflict).toHaveTextContent(
      "Only power-in will be removed, as power-out",
    );
    await expect(conflict).toHaveTextContent("also used by");
    await userEvent.click(modal.getByTestId("delete-connection-confirm"));
    await expect(args.onconfirm).toHaveBeenCalledWith([
      "flight-controller/power-in",
    ]);
  },
};

// Flow steps that highlight the connection are listed: the delete leaves
// them pointing at it, and the player shows it as missing.
export const FlowSteps: Story = {
  args: {
    request: {
      ...siblings,
      flowSteps: [
        "Drone power check: The battery feeds the flight controller",
        "Drone power check: Power reaches every board",
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const modal = within(canvasElement);
    const steps = await modal.findByTestId("delete-connection-flow-steps");
    await expect(within(steps).getAllByRole("listitem")).toHaveLength(2);
  },
};
