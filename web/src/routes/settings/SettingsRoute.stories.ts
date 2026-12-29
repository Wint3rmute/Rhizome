import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { storyProject } from "../../storyProject";
import { getTourRequest } from "../../tour/tourRequest.svelte";
import SettingsRoute from "./+page.svelte";

// The settings page: Start the guided tour opens a project's overview and
// starts the tour there.
const project = storyProject("Settings tour", {
  "main.hcl": 'system "main" {}\n',
});
const goto = fn();

const meta = {
  title: "Pages/Settings",
  component: SettingsRoute,
  parameters: {
    layout: "fullscreen",
    sveltekit_experimental: {
      navigation: { goto, afterNavigate: { from: null } },
    },
  },
  tags: ["no-vrt"],
  loaders: [
    () => {
      goto.mockClear();
      return project.seed();
    },
  ],
} satisfies Meta<typeof SettingsRoute>;

export default meta;
type Story = StoryObj<typeof meta>;

export const StartsTheTour: Story = {
  play: async ({ canvasElement }) => {
    const before = getTourRequest().generation;
    await userEvent.click(
      await within(canvasElement).findByRole("button", {
        name: "Start the guided tour",
      }),
    );
    await waitFor(() => expect(getTourRequest().generation).toBe(before + 1));
    const id = getTourRequest().projectId;
    await expect(id).not.toBeNull();
    await expect(goto).toHaveBeenLastCalledWith(
      `/projects/${String(id)}/overview`,
    );
  },
};
