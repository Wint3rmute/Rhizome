import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, fn, userEvent, within } from "storybook/test";
import RenameSystemModal from "./RenameSystemModal.svelte";

const meta = {
  title: "Inventory/RenameSystemModal",
  component: RenameSystemModal,
  args: {
    request: {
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
} satisfies Meta<typeof RenameSystemModal>;

export default meta;

type Story = StoryObj<typeof meta>;

// Everything that follows the rename, and what it cannot reach.
export const Default: Story = {
  play: async ({ canvasElement }) => {
    const modal = within(canvasElement);
    await expect(
      await modal.findByTestId("rename-system-views"),
    ).toHaveTextContent("2 views bound to it");
    await expect(
      modal.getByTestId("rename-system-components"),
    ).toHaveTextContent("3 placed components");
    await expect(modal.getByTestId("rename-system-docs")).toHaveTextContent(
      "docs/lab.md",
    );
    await expect(
      modal.getByTestId("rename-system-not-updated"),
    ).toHaveTextContent("links and bookmarks");
    await expect(
      modal.getByTestId("rename-system-default-view"),
    ).toHaveTextContent("views/lab.hcl");
  },
};

// A fresh system: nothing bound, nothing placed, no description.
export const EmptySystem: Story = {
  args: {
    request: {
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
    await expect(modal.queryByTestId("rename-system-docs")).toBeNull();
    await expect(modal.queryByTestId("rename-system-default-view")).toBeNull();
  },
};

export const ConfirmRenames: Story = {
  tags: ["no-vrt"],
  play: async ({ canvasElement, args }) => {
    const modal = within(canvasElement);
    await userEvent.click(await modal.findByTestId("rename-system-confirm"));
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
