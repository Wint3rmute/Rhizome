import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, waitFor, within } from "storybook/test";
import AuditTrailPage from "./AuditTrailPage.svelte";
import { ActivityClient } from "../../account/activity";
import { fakeAccount } from "../../testing/fakeAccountServer";
import {
  fakeEvent,
  makeFakeActivityServer,
} from "../../testing/fakeActivityServer";

// `/admin/events` over a fake database-mode server: everything that happened
// on the instance, newest first, with who acted, where and through what, and
// a filter that keeps one kind of event.
const mateusz = fakeAccount("mateusz", {
  displayName: "Mateusz",
  isAdmin: true,
});
const ada = fakeAccount("ada", { displayName: "Ada Lovelace" });

const trail = [
  fakeEvent(48, "project.saved", {
    via: "mcp",
    agent: true,
    client: "claude-code",
    token: "laptop",
    revision: 18,
    payload: { tool: "edit_file" },
  }),
  fakeEvent(47, "auth.login_failed", {
    actor: null,
    via: "mcp",
    project: null,
    payload: { method: "token" },
  }),
  fakeEvent(46, "token.created", {
    project: null,
    payload: { name: "laptop", scope: "write" },
  }),
  fakeEvent(45, "group.member_role_changed", {
    actor: { handle: "mateusz", displayName: "Mateusz" },
    project: null,
    group: "crew",
    payload: { member: "ada", from: null, to: "member" },
  }),
  fakeEvent(44, "user.deactivated", {
    actor: null,
    via: "cli",
    project: null,
    payload: { user: "grace" },
  }),
  fakeEvent(43, "auth.login", {
    project: null,
    payload: { method: "sign-in-link" },
  }),
];

const meta = {
  title: "Components/Account/AuditTrailPage",
  component: AuditTrailPage,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof AuditTrailPage>;

export default meta;

type Story = StoryObj<typeof meta>;

/** An admin looking at the whole trail. */
const adminArgs = {
  me: mateusz,
  client: new ActivityClient({
    fetch: makeFakeActivityServer({ trail }).fetch,
    headers: () => ({}),
  }),
};

/** Saves, sign-ins, tokens, groups and accounts, by people, agents and the command line. */
export const Events: Story = {
  args: adminArgs,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() =>
      expect(canvas.getAllByTestId("audit-event")).toHaveLength(6),
    );
    await expect(
      canvas.getByText("failed to sign in with an access token"),
    ).toBeInTheDocument();
    await expect(
      canvas.getByText('MCP (claude-code, token "laptop")'),
    ).toBeInTheDocument();
    // Who acted and through what: the command line, with no account.
    await expect(canvas.getAllByText("Command line")).toHaveLength(2);
  },
};

/** The filter keeps one kind of event. */
export const FilteredToSignIns: Story = {
  tags: ["no-vrt"],
  args: adminArgs,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() =>
      expect(canvas.getAllByTestId("audit-event")).toHaveLength(6),
    );
    await userEvent.selectOptions(
      canvas.getByTestId("audit-trail-kind"),
      "auth.",
    );
    await waitFor(() =>
      expect(canvas.getAllByTestId("audit-event")).toHaveLength(2),
    );
  },
};

/** Someone who is not an admin sees why there is nothing. */
export const NotAnAdmin: Story = {
  tags: ["no-vrt"],
  args: {
    me: ada,
    client: new ActivityClient({
      fetch: makeFakeActivityServer({ trail, admin: false }).fetch,
      headers: () => ({}),
    }),
  },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByText("Only admins can see the audit trail."),
    ).toBeInTheDocument();
  },
};
