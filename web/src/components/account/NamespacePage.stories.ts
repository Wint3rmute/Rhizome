import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, within } from "storybook/test";
import NamespacePage from "./NamespacePage.svelte";
import { SharingClient } from "../../account/sharing";
import { fakeAccount } from "../../testing/fakeAccountServer";
import {
  fakeGroup,
  fakeProject,
  makeFakeSharingServer,
} from "../../testing/fakeSharingServer";

// `/projects/<handle>` over a fake database-mode server: a user's or a
// group's projects, the ones the viewer can see.
const ada = fakeAccount("ada", { displayName: "Ada Lovelace" });
const grace = fakeAccount("grace", { displayName: "Grace Hopper" });

function client(): SharingClient {
  return new SharingClient({
    fetch: makeFakeSharingServer({
      me: ada,
      users: [grace],
      groups: [
        fakeGroup("drone-team", [{ user: ada, role: "owner" }], {
          displayName: "Drone team",
        }),
      ],
      projects: [
        {
          project: fakeProject("grace/compiler", {
            name: "Compiler",
            role: "viewer",
          }),
          members: [],
        },
        {
          project: fakeProject("grace/cobol", {
            name: "COBOL",
            role: "editor",
            visibility: "internal",
          }),
          members: [],
        },
        {
          project: fakeProject("drone-team/rover", { name: "Rover" }),
          members: [],
        },
      ],
    }).fetch,
    headers: () => ({}),
  });
}

const meta = {
  title: "Components/Account/NamespacePage",
  component: NamespacePage,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof NamespacePage>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Someone else's projects: you may view one and edit the other. */
export const UserProjects: Story = {
  args: { namespace: "grace", client: client() },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("heading", { name: "Grace Hopper" }),
    ).toBeInTheDocument();
    await expect(await canvas.findByText("Compiler")).toBeInTheDocument();
    await expect(canvas.getByText("View only")).toBeInTheDocument();
    await expect(canvas.getByText("Internal")).toBeInTheDocument();
    await expect(canvas.queryByRole("button", { name: "Rename" })).toBeNull();
  },
};

/** A group's projects link to the group's members. */
export const GroupProjects: Story = {
  args: { namespace: "drone-team", client: client() },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("heading", { name: "Drone team" }),
    ).toBeInTheDocument();
    await expect(
      canvas.getByRole("link", { name: "Group members" }),
    ).toHaveAttribute("href", expect.stringContaining("/groups/drone-team"));
    await expect(await canvas.findByText("Rover")).toBeInTheDocument();
    await expect(
      canvas.queryByRole("button", { name: /^(Rename|Delete)$/ }),
    ).toBeNull();
    await expect(canvas.queryByRole("link", { name: "Edit" })).toBeNull();
  },
};

/** A handle nobody has. */
export const Unknown: Story = {
  tags: ["no-vrt"],
  args: { namespace: "nobody", client: client() },
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByText("Nobody here"),
    ).toBeInTheDocument();
  },
};

export const EmptyPersonal: Story = {
  tags: ["no-vrt"],
  args: { namespace: "ada", owner: { ...ada, kind: "user" }, me: ada },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByText("No projects yet."),
    ).toBeInTheDocument();
  },
};

const emptyGroup = {
  namespace: "drone-team",
  owner: {
    kind: "group",
    handle: "drone-team",
    displayName: "Drone team",
    deactivated: false,
  },
} as const;

export const EmptyGroupAsAdmin: Story = {
  tags: ["no-vrt"],
  args: { ...emptyGroup, me: { ...ada, isAdmin: true } },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByText("No projects yet."),
    ).toBeInTheDocument();
  },
};

export const EmptyGroupAsViewer: Story = {
  tags: ["no-vrt"],
  args: { ...emptyGroup, me: ada },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByText("No projects you can see."),
    ).toBeInTheDocument();
  },
};
