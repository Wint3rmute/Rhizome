import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, waitFor, within } from "storybook/test";
import GroupPage from "./GroupPage.svelte";
import { SharingClient } from "../../account/sharing";
import { fakeAccount } from "../../testing/fakeAccountServer";
import {
  fakeGroup,
  makeFakeSharingServer,
} from "../../testing/fakeSharingServer";

// One group over a fake database-mode server: its default role on its
// projects and its members. Owners manage it; members may only leave.
const ada = fakeAccount("ada", { displayName: "Ada Lovelace" });
const grace = fakeAccount("grace", { displayName: "Grace Hopper" });
const alan = fakeAccount("alan", { displayName: "Alan Turing" });

function client(me: typeof ada): SharingClient {
  return new SharingClient({
    fetch: makeFakeSharingServer({
      me,
      users: [ada, grace, alan].filter((user) => user !== me),
      groups: [
        fakeGroup(
          "drone-team",
          [
            { user: ada, role: "owner" },
            { user: grace, role: "member" },
          ],
          { displayName: "Drone team", defaultRole: "editor" },
        ),
      ],
    }).fetch,
    headers: () => ({}),
  });
}

const meta = {
  title: "Components/Account/GroupPage",
  component: GroupPage,
  parameters: { layout: "fullscreen" },
  args: { handle: "drone-team" },
} satisfies Meta<typeof GroupPage>;

export default meta;

type Story = StoryObj<typeof meta>;

/** The owner's view: every control, and a form to add members. */
export const Owner: Story = {
  args: { client: client(ada), myHandle: "ada" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("heading", { name: "Drone team" }),
    ).toBeInTheDocument();
    await expect(canvas.getByLabelText("Default role")).toHaveValue("editor");
    await expect(canvas.getAllByTestId("group-member-row")).toHaveLength(2);
    await expect(
      canvas.getByTestId("add-group-member-form"),
    ).toBeInTheDocument();
  },
};

/** Owners add people by handle. */
export const AddMember: Story = {
  tags: ["no-vrt"],
  args: { client: client(ada), myHandle: "ada" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const form = within(await canvas.findByTestId("add-group-member-form"));
    await userEvent.type(form.getByLabelText("User handle"), "alan");
    await userEvent.click(form.getByRole("button", { name: "Add" }));
    await waitFor(() =>
      expect(canvas.getAllByTestId("group-member-row")).toHaveLength(3),
    );
  },
};

/** A member sees the others, and may only leave. */
export const Member: Story = {
  args: { client: client(grace), myHandle: "grace" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("heading", { name: "Drone team" }),
    ).toBeInTheDocument();
    await expect(canvas.getByLabelText("Default role")).toBeDisabled();
    await expect(canvas.queryByTestId("add-group-member-form")).toBeNull();
    await expect(canvas.getAllByRole("button", { name: "Leave" })).toHaveLength(
      1,
    );
    await expect(canvas.queryByRole("button", { name: "Remove" })).toBeNull();
  },
};
