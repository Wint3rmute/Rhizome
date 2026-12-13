import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, fn, userEvent, within } from "storybook/test";
import SharedControlsGallery from "./SharedControlsGallery.svelte";

// The small shared controls every page builds on: IconButton, Tag and
// StatusBadge, plus the `.row-select` row treatment. One screenshot covers
// all their sizes and tones in both themes.

const meta = {
  title: "Components/SharedControls",
  component: SharedControlsGallery,
  parameters: { layout: "fullscreen" },
  args: { onaction: fn() },
} satisfies Meta<typeof SharedControlsGallery>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Every size and tone; icon-only buttons are named by their label. */
export const Gallery: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    // `label` names the button and gives it the matching tooltip.
    const close = canvas.getByRole("button", { name: "Close" });
    await expect(close).toHaveAttribute("title", "Close");
    await userEvent.click(close);
    await expect(args.onaction).toHaveBeenCalledWith("close");
    // Status never depends on colour alone: each badge draws an icon.
    for (const word of ["Passed", "Partial", "Failed", "None"]) {
      await expect(
        canvas.getByText(word).querySelector("svg[data-icon]"),
      ).not.toBeNull();
    }
  },
};

/** A row action stays reachable from the keyboard, and Tag removes itself. */
export const KeyboardAndRemove: Story = {
  tags: ["no-vrt"],
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const rowAction = canvas.getByRole("button", { name: "Delete row" });
    rowAction.focus();
    await userEvent.keyboard("{Enter}");
    await expect(args.onaction).toHaveBeenCalledWith("delete-row");

    await userEvent.click(
      canvas.getByRole("button", { name: "Remove tag rf" }),
    );
    await expect(canvas.queryByText("rf")).toBeNull();
    await expect(canvas.getByText("power")).toBeInTheDocument();
  },
};

/** A segment is a pressed toggle; a disabled one cannot be chosen. */
export const SegmentedChoice: Story = {
  tags: ["no-vrt"],
  play: async ({ canvasElement }) => {
    const group = within(
      within(canvasElement).getByRole("group", { name: "Group by" }),
    );
    const flat = group.getByRole("button", { name: "Flat" });
    await expect(flat).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(flat);
    await expect(flat).toHaveAttribute("aria-pressed", "true");
    await expect(group.getByRole("button", { name: "Peer" })).toBeDisabled();
  },
};
