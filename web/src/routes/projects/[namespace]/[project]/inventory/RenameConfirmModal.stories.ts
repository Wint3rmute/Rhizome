import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, fn, userEvent, within } from "storybook/test";
import RenameConfirmModal from "./RenameConfirmModal.svelte";

const meta = {
  title: "Inventory/RenameConfirmModal",
  component: RenameConfirmModal,
  args: {
    request: {
      kind: "system",
      from: "demo-system",
      to: "lab",
      impact: {
        views: ["views/demo-system.hcl", "views/power.hcl"],
        components: 3,
        hasDocs: true,
        defaultView: "views/demo-system.hcl",
      },
    },
    onconfirm: fn(),
    onclose: fn(),
  },
} satisfies Meta<typeof RenameConfirmModal>;

export default meta;

type Story = StoryObj<typeof meta>;

// Everything that follows a system rename, and what it cannot reach.
export const System: Story = {
  play: async ({ canvasElement }) => {
    const modal = within(canvasElement);
    await expect(
      await modal.findByRole("dialog", { name: "Rename system" }),
    ).toBeTruthy();
    await expect(modal.getByTestId("rename-system-views")).toHaveTextContent(
      "2 views bound to it",
    );
    await expect(
      modal.getByTestId("rename-system-components"),
    ).toHaveTextContent("3 placed components");
    await expect(modal.getByTestId("rename-docs")).toHaveTextContent(
      "docs/lab.md",
    );
    await expect(modal.getByTestId("rename-not-updated")).toHaveTextContent(
      "links and bookmarks",
    );
    await expect(modal.getByTestId("rename-default-view")).toHaveTextContent(
      "views/lab.hcl",
    );
  },
};

// A fresh system: nothing bound, nothing placed, no description.
export const EmptySystem: Story = {
  args: {
    request: {
      kind: "system",
      from: "aux-system",
      to: "spare",
      impact: { views: [], components: 0, hasDocs: false, defaultView: null },
    },
  },
  play: async ({ canvasElement }) => {
    const modal = within(canvasElement);
    await expect(
      await modal.findByTestId("rename-system-views"),
    ).toHaveTextContent("No view is bound");
    await expect(modal.queryByTestId("rename-docs")).toBeNull();
    await expect(modal.queryByTestId("rename-default-view")).toBeNull();
  },
};

// A definition placed in more places than the list shows: the count is
// exact, the list is cut.
export const Definition: Story = {
  args: {
    request: {
      kind: "definition",
      from: "battery",
      to: "cell",
      impact: {
        placements: [
          "demo-system/battery",
          "demo-system/spare",
          "aux-system/battery",
          "pack/a",
          "pack/b",
          "pack/c",
        ],
        hasDocs: true,
        defaultView: "views/battery.hcl",
      },
    },
  },
  play: async ({ canvasElement }) => {
    const modal = within(canvasElement);
    await expect(
      await modal.findByRole("dialog", { name: "Rename definition" }),
    ).toBeTruthy();
    const placements = modal.getByTestId("rename-definition-placements");
    await expect(placements).toHaveTextContent("6 placements");
    await expect(placements).toHaveTextContent("and 1 more");
    await expect(placements).not.toHaveTextContent("pack/c");
    await expect(
      modal.getByTestId("rename-definition-nodes"),
    ).toHaveTextContent('node "battery"');
    await expect(modal.getByTestId("rename-default-view")).toHaveTextContent(
      "definition's diagram",
    );
    await expect(modal.queryByTestId("rename-system-views")).toBeNull();
    await expect(
      modal.getByRole("button", { name: "Rename definition" }),
    ).toBeTruthy();
  },
};

// A protocol spoken by ports and carried by another protocol. Views and docs
// never name one, so only the model follows.
export const Protocol: Story = {
  args: {
    request: {
      kind: "protocol",
      from: "power",
      to: "dc",
      impact: {
        ports: ["battery · power-out", "mcu · power-in"],
        carriers: ["bus"],
        hasDocs: false,
        defaultView: null,
      },
    },
  },
  play: async ({ canvasElement }) => {
    const modal = within(canvasElement);
    await expect(
      await modal.findByRole("dialog", { name: "Rename protocol" }),
    ).toBeTruthy();
    await expect(modal.getByTestId("rename-protocol-ports")).toHaveTextContent(
      "2 ports",
    );
    await expect(
      modal.getByTestId("rename-protocol-carriers"),
    ).toHaveTextContent("1 protocol carrying it: bus");
    await expect(modal.queryByTestId("rename-docs")).toBeNull();
    await expect(modal.queryByTestId("rename-default-view")).toBeNull();
    await expect(
      modal.getByRole("button", { name: "Rename protocol" }),
    ).toBeTruthy();
  },
};

// An unused definition with no description or diagram.
export const UnusedDefinition: Story = {
  tags: ["no-vrt"],
  args: {
    request: {
      kind: "definition",
      from: "spare",
      to: "reserve",
      impact: { placements: [], hasDocs: false, defaultView: null },
    },
  },
  play: async ({ canvasElement }) => {
    const modal = within(canvasElement);
    await expect(
      await modal.findByTestId("rename-definition-placements"),
    ).toHaveTextContent("Nothing places this definition yet.");
    await expect(modal.queryByTestId("rename-docs")).toBeNull();
  },
};

export const ConfirmRenames: Story = {
  tags: ["no-vrt"],
  play: async ({ canvasElement, args }) => {
    const modal = within(canvasElement);
    await userEvent.click(await modal.findByTestId("rename-confirm"));
    await expect(args.onconfirm).toHaveBeenCalledOnce();
  },
};

export const CancelCloses: Story = {
  tags: ["no-vrt"],
  play: async ({ canvasElement, args }) => {
    const modal = within(canvasElement);
    await userEvent.click(await modal.findByRole("button", { name: "Cancel" }));
    await expect(args.onclose).toHaveBeenCalledOnce();
    await expect(args.onconfirm).not.toHaveBeenCalled();
  },
};
