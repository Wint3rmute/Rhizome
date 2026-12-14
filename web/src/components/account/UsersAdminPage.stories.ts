import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, within } from "storybook/test";
import UsersAdminPage from "./UsersAdminPage.svelte";
import { AccountClient } from "../../account/account";
import {
  fakeAccount,
  makeFakeAccountServer,
} from "../../testing/fakeAccountServer";

// `/admin/users` over a fake database-mode server: every account with its
// badges, and the button that deactivates or reactivates it. An admin cannot
// deactivate themselves, so their own row has no button.
const mateusz = fakeAccount("mateusz", {
  displayName: "Mateusz",
  isAdmin: true,
  createdAt: "2026-09-01T10:00:00.000Z",
});
const ada = fakeAccount("ada", {
  displayName: "Ada Lovelace",
  createdAt: "2026-10-12T10:00:00.000Z",
});
const guest = fakeAccount("guest-3fa9c2d1", {
  displayName: "guest-3fa9c2d1",
  isGuest: true,
  createdAt: "2026-11-20T10:00:00.000Z",
});
const former = fakeAccount("grace", {
  displayName: "Grace Hopper",
  deactivated: true,
  createdAt: "2026-09-15T10:00:00.000Z",
});
const everyone = [mateusz, ada, guest, former];

const meta = {
  title: "Components/Account/UsersAdminPage",
  component: UsersAdminPage,
  parameters: {
    layout: "fullscreen",
  },
} satisfies Meta<typeof UsersAdminPage>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Every kind of account: admin, member, guest and deactivated. */
export const Accounts: Story = {
  args: {
    me: mateusz,
    users: everyone,
    client: new AccountClient({
      fetch: makeFakeAccountServer({ me: mateusz, users: everyone }).fetch,
    }),
  },
  play: async ({ canvasElement }) => {
    const rows = within(canvasElement).getAllByTestId("user-row");
    await expect(rows).toHaveLength(4);
    const [mine, member, , deactivated] = rows.map((row) => within(row));
    await expect(mine?.queryByRole("button")).toBeNull();
    await expect(
      member?.getByRole("button", { name: "Deactivate" }),
    ).toBeInTheDocument();
    await expect(deactivated?.getByText("deactivated")).toBeInTheDocument();
    await expect(
      deactivated?.getByRole("button", { name: "Reactivate" }),
    ).toBeInTheDocument();
  },
};

/** Reactivating needs no confirmation and updates the row at once. */
export const Reactivate: Story = {
  // Ends in a layout the Accounts story already shows.
  tags: ["no-vrt"],
  args: {
    me: mateusz,
    users: everyone,
    client: new AccountClient({
      fetch: makeFakeAccountServer({ me: mateusz, users: everyone }).fetch,
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const grace = canvas
      .getAllByTestId("user-row")
      .find((each) => each.textContent.includes("@grace"));
    if (!grace) throw new Error("no row for @grace");
    const row = within(grace);
    row.getByRole("button", { name: "Reactivate" }).click();
    await expect(
      await row.findByRole("button", { name: "Deactivate" }),
    ).toBeInTheDocument();
    await expect(row.queryByText("deactivated")).toBeNull();
  },
};

/** Only admins see the accounts. */
export const NotAnAdmin: Story = {
  tags: ["no-vrt"],
  args: {
    me: ada,
    users: [],
  },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("alert")).toHaveTextContent(
      "Only admins can see the accounts.",
    );
  },
};
