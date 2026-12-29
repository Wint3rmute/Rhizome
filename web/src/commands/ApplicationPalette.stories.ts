import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, fn, userEvent, within } from "storybook/test";
import { storyProject } from "../storyProject";
import ApplicationPalette from "./ApplicationPalette.svelte";

const project = storyProject("Application palette", { "main.hcl": "" });
const goto = fn();

const meta = {
  title: "Commands/ApplicationPalette",
  component: ApplicationPalette,
  parameters: {
    layout: "fullscreen",
    sveltekit_experimental: { navigation: { goto } },
  },
  tags: ["no-vrt"],
  loaders: [() => project.seed()],
} satisfies Meta<typeof ApplicationPalette>;

export default meta;
type Story = StoryObj<typeof meta>;

export const OpensAndCreatesProjects: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const pick = async (name: RegExp) => {
      await userEvent.keyboard("{Control>}k{/Control}");
      await userEvent.click(await canvas.findByRole("option", { name }));
    };
    await userEvent.keyboard("{Control>}k{/Control}");
    for (const name of [
      /^Create new empty project/,
      /^Create project from example/,
      /^Cycle theme/,
    ]) {
      await expect(await canvas.findByRole("option", { name })).toBeVisible();
    }
    await userEvent.keyboard("{Control>}k{/Control}");
    await pick(/^Open Project: .*Application palette/);
    await expect(goto).toHaveBeenLastCalledWith(
      `/projects/${project.id}/overview`,
    );

    await pick(/^Create project from example/);
    await canvas.findByRole("heading", {
      name: "Choose an Example Architecture",
    });
  },
};
