import type { Meta, StoryObj } from "@storybook/svelte";
import ScrollingBackgroundFrame from "./ScrollingBackgroundFrame.svelte";

const meta = {
  title: "Components/ScrollingBackground",
  component: ScrollingBackgroundFrame,
  parameters: {
    layout: "fullscreen",
  },
} satisfies Meta<typeof ScrollingBackgroundFrame>;

export default meta;

type Story = StoryObj<typeof meta>;

// The VRT run disables CSS animations, which parks the strip at offset 0, so
// this is deterministic. It guards the desktop-width layout: every screenshot
// tile must keep its natural width, not shrink to fit the strip.
export const Default: Story = {};
