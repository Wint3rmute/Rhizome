import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, within } from "storybook/test";
import { fakeAccount } from "../testing/fakeAccountServer";
import ApplicationSidebar from "./ApplicationSidebar.svelte";

const meta = {
  title: "Components/ApplicationSidebar",
  component: ApplicationSidebar,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof ApplicationSidebar>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Administrator: Story = {
  args: { account: fakeAccount("ada", { isAdmin: true }) },
  play: async ({ canvasElement }) => {
    const nav = within(canvasElement);
    await expect(
      nav.getByRole("link", { name: "Your projects" }),
    ).toHaveAttribute("href", "/projects/ada");
    await expect(nav.getByRole("link", { name: "Users" })).toHaveAttribute(
      "href",
      "/admin/users",
    );
    await expect(
      nav.getByRole("link", { name: "Instance settings" }),
    ).toHaveAttribute("href", "/admin/settings");
  },
};

export const Visitor: Story = {
  tags: ["no-vrt"],
  args: { account: null },
  play: async ({ canvasElement }) => {
    const nav = within(canvasElement);
    await expect(nav.queryByText("Administration")).toBeNull();
    await expect(nav.queryByText("Your projects")).toBeNull();
    await expect(nav.getByText("All projects")).toBeInTheDocument();
  },
};
