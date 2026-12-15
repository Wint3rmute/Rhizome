import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, within } from "storybook/test";
import InstanceSettingsPage from "./InstanceSettingsPage.svelte";
import { EmbedLinksClient } from "../../embeds/embeds";
import { fakeAccount } from "../../testing/fakeAccountServer";
import { fakeEmbedServer } from "../../testing/fakeEmbedServer";

// `/admin/settings` over a fake database-mode server: the switch that turns
// embed links off for the whole instance.
const mateusz = fakeAccount("mateusz", {
  displayName: "Mateusz",
  isAdmin: true,
});

const meta = {
  title: "Components/Account/InstanceSettingsPage",
  component: InstanceSettingsPage,
  parameters: {
    layout: "fullscreen",
  },
} satisfies Meta<typeof InstanceSettingsPage>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Embed links on, the default; switching them off asks the server. */
export const EmbedLinksOn: Story = {
  args: {
    me: mateusz,
    settings: { embedLinks: true },
    client: new EmbedLinksClient({
      fetch: fakeEmbedServer().fetch,
      headers: () => ({}),
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const toggle = canvas.getByRole("checkbox", { name: "Embed links" });
    await expect(toggle).toBeChecked();
  },
};

/** Turning them off. */
export const TurnOff: Story = {
  tags: ["no-vrt"],
  args: {
    me: mateusz,
    settings: { embedLinks: true },
    client: new EmbedLinksClient({
      fetch: fakeEmbedServer().fetch,
      headers: () => ({}),
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const toggle = canvas.getByRole("checkbox", { name: "Embed links" });
    await userEvent.click(toggle);
    await expect(toggle).not.toBeChecked();
  },
};

/** Only admins change the settings. */
export const NotAnAdmin: Story = {
  tags: ["no-vrt"],
  args: {
    me: fakeAccount("ada", { displayName: "Ada" }),
    settings: { embedLinks: true },
  },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("alert")).toHaveTextContent(
      "Only admins",
    );
  },
};
