import type { Meta, StoryObj } from "@storybook/svelte";
import ScrollingBackground from "./ScrollingBackground.svelte";

const meta = {
  title: "Components/ScrollingBackground",
  component: ScrollingBackground,
  parameters: {
    layout: "fullscreen",
  },
} satisfies Meta<typeof ScrollingBackground>;

export default meta;

type Story = StoryObj<typeof meta>;

// Animated, and the desktop-width layout is covered by the Pages/Landing
// NoProjects baseline, which shows the strip behind the hero card.
export const Default: Story = {
  tags: ["no-vrt"],
};
