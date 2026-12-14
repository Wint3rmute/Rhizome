import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, within } from "storybook/test";
import GroupsPage from "./GroupsPage.svelte";
import { SharingClient } from "../../account/sharing";
import { fakeAccount } from "../../testing/fakeAccountServer";
import {
  fakeGroup,
  makeFakeSharingServer,
} from "../../testing/fakeSharingServer";

// `/groups` over a fake database-mode server: the groups you are in and,
// for admins, the form that creates one.
const ada = fakeAccount("ada", { displayName: "Ada Lovelace" });
const grace = fakeAccount("grace", { displayName: "Grace Hopper" });

function client(groups: ReturnType<typeof fakeGroup>[]): SharingClient {
  return new SharingClient({
    fetch: makeFakeSharingServer({ me: ada, users: [grace], groups }).fetch,
    headers: () => ({}),
  });
}

const meta = {
  title: "Components/Account/GroupsPage",
  component: GroupsPage,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof GroupsPage>;

export default meta;

type Story = StoryObj<typeof meta>;

/** An admin's view: groups they own or are in, and the form. */
export const Groups: Story = {
  args: {
    isAdmin: true,
    client: client([
      fakeGroup("drone-team", [{ user: ada, role: "owner" }], {
        displayName: "Drone team",
      }),
      fakeGroup(
        "compilers",
        [
          { user: grace, role: "owner" },
          { user: ada, role: "member" },
        ],
        { displayName: "Compilers" },
      ),
    ]),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText("Drone team")).toBeInTheDocument();
    await expect(canvas.getByText("Compilers")).toBeInTheDocument();
    await expect(canvas.getAllByText("owner")).toHaveLength(1);
    await expect(canvas.getByTestId("new-group-form")).toBeInTheDocument();
  },
};

/** Not an admin and in no group yet: no form, and who can make one. */
export const NoGroups: Story = {
  args: { client: client([]), isAdmin: false },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByTestId("no-groups")).toBeInTheDocument();
    await expect(canvas.queryByTestId("new-group-form")).toBeNull();
    await expect(
      canvas.getByTestId("admins-create-groups"),
    ).toBeInTheDocument();
  },
};
