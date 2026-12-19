import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, waitFor, within } from "storybook/test";
import ProjectSettingsPage from "./ProjectSettingsPage.svelte";
import { SharingClient } from "../../account/sharing";
import { fakeAccount } from "../../testing/fakeAccountServer";
import {
  fakeGroup,
  fakeProject,
  makeFakeSharingServer,
} from "../../testing/fakeSharingServer";

// A project's sharing settings over a fake database-mode server: who may
// see it, who it grants a role to, and where it may move.
const ada = fakeAccount("ada", { displayName: "Ada Lovelace" });
const grace = fakeAccount("grace", { displayName: "Grace Hopper" });
const alan = fakeAccount("alan", { displayName: "Alan Turing" });

function client(role: "owner" | "viewer"): SharingClient {
  return new SharingClient({
    fetch: makeFakeSharingServer({
      me: ada,
      users: [grace, alan],
      groups: [
        fakeGroup("drone-team", [{ user: ada, role: "owner" }], {
          displayName: "Drone team",
        }),
      ],
      projects: [
        {
          project: fakeProject("ada/drone", {
            name: "Drone",
            role,
            visibility: "private",
          }),
          members: [
            {
              kind: "user",
              handle: "grace",
              displayName: "Grace Hopper",
              role: "editor",
              deactivated: false,
            },
            {
              kind: "group",
              handle: "drone-team",
              displayName: "Drone team",
              role: "viewer",
              deactivated: false,
            },
          ],
        },
      ],
    }).fetch,
    headers: () => ({}),
  });
}

const meta = {
  title: "Components/Account/ProjectSettingsPage",
  component: ProjectSettingsPage,
  parameters: { layout: "fullscreen" },
  args: { projectId: "ada/drone", myHandle: "ada", sharing: true },
} satisfies Meta<typeof ProjectSettingsPage>;

export default meta;

type Story = StoryObj<typeof meta>;

/** The owner's view: visibility, members and the move form. */
export const Owner: Story = {
  args: { client: client("owner") },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("radio", { name: /Private/ }),
    ).toBeChecked();
    await expect(await canvas.findAllByTestId("member-row")).toHaveLength(2);
    await expect(canvas.getByLabelText("Role of grace")).toHaveValue("editor");
    // Only the group she owns is a move target (the project is hers already).
    const move = within(canvas.getByTestId("move-form"));
    await expect(
      move.getByRole("option", { name: "drone-team" }),
    ).toBeInTheDocument();
    await expect(move.queryByRole("option", { name: "ada" })).toBeNull();
  },
};

/** Granting a role adds the member to the list. */
export const AddMember: Story = {
  tags: ["no-vrt"],
  args: { client: client("owner") },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const form = within(await canvas.findByTestId("add-member-form"));
    await userEvent.type(form.getByLabelText("User or group"), "alan");
    await userEvent.click(form.getByRole("button", { name: "Add" }));
    await waitFor(() =>
      expect(canvas.getAllByTestId("member-row")).toHaveLength(3),
    );
    await expect(canvas.getByLabelText("Role of alan")).toHaveValue("viewer");
  },
};

/** Anyone else sees who may see it, and why they cannot change it. */
export const NotAnOwner: Story = {
  args: { client: client("viewer") },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByTestId("not-an-owner")).toBeInTheDocument();
    await expect(canvas.getByRole("radio", { name: /Private/ })).toBeDisabled();
    await expect(canvas.queryByTestId("member-list")).toBeNull();
  },
};

/** Folder mode: no accounts, so only the general actions remain. */
export const FolderMode: Story = {
  args: { sharing: false },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("button", { name: "Export project as zip" }),
    ).toBeInTheDocument();
    await expect(canvas.queryByText("Who can see it")).toBeNull();
  },
};
