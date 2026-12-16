import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, waitFor, within } from "storybook/test";
import Navbar from "../Navbar.svelte";
import { fakeAccount } from "../../testing/fakeAccountServer";

// The account menu, where the app shows it: at the right end of the navbar,
// opening to the left. The navbar takes the account as a prop here (null for
// a visitor), which also shows the menu without a database-mode server.
// Each story opens the menu with daisyUI's `dropdown-open` class: a click
// opens it by focusing the button, but a test browser's frame need not have
// focus, and then neither does the button.
const meta = {
  title: "Components/Account/AccountMenu",
  component: Navbar,
  parameters: {
    layout: "fullscreen",
  },
} satisfies Meta<typeof Navbar>;

export default meta;

type Story = StoryObj<typeof meta>;

async function openMenu(canvasElement: HTMLElement): Promise<HTMLElement> {
  const menu = within(canvasElement).getByTestId("account-menu");
  menu.classList.add("dropdown-open");
  const content = within(menu).getByTestId("account-menu-content");
  await waitFor(() => expect(content).toBeVisible());
  return content;
}

/** An admin sees the users page and can sign out. */
export const Admin: Story = {
  args: {
    account: fakeAccount("mateusz", {
      displayName: "Mateusz",
      isAdmin: true,
    }),
  },
  play: async ({ canvasElement }) => {
    const content = within(await openMenu(canvasElement));
    await expect(content.getByText("@mateusz")).toBeInTheDocument();
    await expect(content.getByText("admin")).toBeInTheDocument();
    await expect(
      content.getByRole("link", { name: "Your projects" }),
    ).toHaveAttribute("href", expect.stringContaining("/projects/mateusz"));
    await expect(
      content.getByRole("link", { name: "Groups" }),
    ).toBeInTheDocument();
    await expect(
      content.getByRole("link", { name: "Access tokens" }),
    ).toBeInTheDocument();
    await expect(
      content.getByRole("link", { name: "Users" }),
    ).toBeInTheDocument();
    await expect(
      content.getByRole("link", { name: "Admin area" }),
    ).toHaveAttribute("href", "/admin/settings");
    await expect(
      content.getByRole("button", { name: "Sign out" }),
    ).toBeInTheDocument();
  },
};

/**
 * A guest account, made by a visitor's first change. Guests cannot sign
 * back in, so there is no "Sign out" to lose the account with.
 */
export const Guest: Story = {
  args: {
    account: fakeAccount("guest-3fa9c2d1", {
      displayName: "Ada",
      isGuest: true,
    }),
  },
  play: async ({ canvasElement }) => {
    const content = within(await openMenu(canvasElement));
    await expect(content.getByText("guest")).toBeInTheDocument();
    await expect(
      content.getByText(/made with your first change/),
    ).toBeInTheDocument();
    await expect(content.queryByRole("link", { name: "Users" })).toBeNull();
    await expect(
      content.queryByRole("button", { name: "Sign out" }),
    ).toBeNull();
  },
};

/** A visitor who has not changed anything yet has no account. */
export const Visitor: Story = {
  // Same layout as Guest with one sentence changed: no new pixels worth a
  // baseline. Play still runs in vitest.
  tags: ["no-vrt"],
  args: {
    account: null,
  },
  play: async ({ canvasElement }) => {
    const content = within(await openMenu(canvasElement));
    await expect(content.getByText("Not signed in")).toBeInTheDocument();
    await expect(
      content.getByText(/first change makes a guest account/),
    ).toBeInTheDocument();
    await expect(
      content.queryByRole("button", { name: "Sign out" }),
    ).toBeNull();
  },
};
