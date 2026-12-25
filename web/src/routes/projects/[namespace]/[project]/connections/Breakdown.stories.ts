import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, within } from "storybook/test";
import AppContentShell from "../../../../../components/AppContentShell.svelte";
import BreakdownStory from "./BreakdownStory.svelte";

const meta = {
  title: "Pages/Connection breakdown",
  component: BreakdownStory,
  tags: ["no-vrt"],
  parameters: { layout: "fullscreen" },
  decorators: [() => ({ Component: AppContentShell })],
} satisfies Meta<typeof BreakdownStory>;
export default meta;
type Story = StoryObj<typeof meta>;
export const SharedUplinks: Story = {
  play: async ({ canvasElement }) => {
    const diagram = within(canvasElement).getByRole("region", {
      name: "Realization diagram",
    });
    await expect(
      within(diagram).getAllByRole("button", { name: /home-uplink/ }),
    ).toHaveLength(2);
  },
};
export const Incomplete: Story = {
  args: { incomplete: true },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("region", {
        name: "Blocking connections",
      }),
    ).toHaveTextContent("thinkcentre-vpn");
  },
};
