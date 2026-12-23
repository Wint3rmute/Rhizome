import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, waitFor, within } from "storybook/test";
import ActivityFeed from "./ActivityFeed.svelte";
import { ActivityClient } from "../../account/activity";
import {
  fakeEntry,
  fakeSession,
  makeFakeActivityServer,
} from "../../testing/fakeActivityServer";

// A project's activity feed on Overview, over a fake database-mode server:
// editing sessions (saves grouped by lock hold, with their undo labels) and
// the renames, visibility and membership changes between them.
const grace = { handle: "grace", displayName: "Grace Hopper" };

const activity = [
  fakeSession({
    changes: { added: 1, removed: 0, changed: 3, renamed: 0 },
    highlights: [
      { entity: "component", path: "esc", change: "added" },
      { entity: "component", path: "gps", change: "changed", fields: ["icon"] },
      { entity: "component", path: "gps", change: "changed", fields: ["icon"] },
      { entity: "component", path: "gps", change: "changed", fields: ["icon"] },
    ],
    labels: ["Rename component", "Move node", "Connect components"],
    firstEvent: 30,
    lastEvent: 43,
  }),
  fakeEntry(29, "member.role_changed", {
    payload: { member: "grace", memberKind: "user", from: null, to: "editor" },
  }),
  fakeEntry(28, "comment.created", {
    payload: {
      view: "drone",
      excerpt:
        "Is the **GPS** on `uart2`? See [the wiring](https://example.com)",
    },
  }),
  fakeSession({
    actor: grace,
    via: "mcp",
    agent: true,
    client: "claude-code",
    from: "2026-12-13T09:20:00.000Z",
    to: "2026-12-13T09:21:00.000Z",
    firstRevision: 3,
    lastRevision: 3,
    saves: 1,
    labels: ["edit_file"],
    firstEvent: 28,
    lastEvent: 28,
  }),
  fakeEntry(20, "project.visibility_changed", {
    payload: { from: "public", to: "private" },
  }),
  fakeEntry(12, "project.renamed", {
    payload: { from: "ada/quadcopter", to: "ada/drone" },
  }),
  fakeSession({
    created: true,
    from: "2026-12-13T09:01:00.000Z",
    to: "2026-12-13T09:08:00.000Z",
    firstRevision: 1,
    lastRevision: 2,
    saves: 2,
    labels: ["Add component"],
    firstEvent: 1,
    lastEvent: 2,
  }),
];

const meta = {
  title: "Components/Account/ActivityFeed",
  component: ActivityFeed,
  parameters: { layout: "padded" },
} satisfies Meta<typeof ActivityFeed>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Sessions by a person and an agent, with the changes between them. */
export const Activity: Story = {
  args: {
    projectId: "ada/drone",
    client: new ActivityClient({
      fetch: makeFakeActivityServer({ activity }).fetch,
      headers: () => ({}),
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() =>
      expect(canvas.getAllByTestId("activity-entry")).toHaveLength(7),
    );
    await expect(
      canvas.getByText(/edited the project: 4 changes/),
    ).toBeInTheDocument();
    await expect(
      canvas.getByText("Rename component · Move node · Connect components"),
    ).toBeInTheDocument();
    await expect(
      canvas.getByText("Grace Hopper via claude-code"),
    ).toBeInTheDocument();
    await expect(
      canvas.getByText(/gave @grace the Editor role/),
    ).toBeInTheDocument();
    await expect(
      canvas.getByText(/created the project: 2 saves/),
    ).toBeInTheDocument();
    // Details stay closed until asked for; a repeated change reads once.
    const changes = canvas.getByTestId("activity-changes");
    await expect(changes).not.toBeVisible();
    await userEvent.click(canvas.getByText(/edited the project: 4 changes/));
    await expect(changes).toBeVisible();
    await expect(changes).toHaveTextContent("×3");
    // A comment's Markdown is rendered, not shown as typed.
    const excerpt = canvas.getByTestId("comment-excerpt");
    await expect(excerpt).toHaveTextContent("Is the GPS on uart2?");
    await expect(excerpt.querySelector("strong")).toHaveTextContent("GPS");
    await expect(excerpt.querySelector("a")).toBeNull();
    // Keep the focus ring of that click out of the screenshot.
    (document.activeElement as HTMLElement | null)?.blur();
  },
};

/** Owners and admins delete an entry after confirming; others see no button. */
export const OwnerDeletes: Story = {
  tags: ["no-vrt"],
  args: {
    projectId: "ada/drone",
    canDelete: true,
    client: new ActivityClient({
      fetch: (input, init) =>
        init?.method === "DELETE"
          ? Promise.resolve(new Response(null, { status: 204 }))
          : makeFakeActivityServer({ activity }).fetch(input, init),
      headers: () => ({}),
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() =>
      expect(canvas.getAllByTestId("activity-entry")).toHaveLength(7),
    );
    // Saves are grouped sessions and have no button.
    const buttons = canvas.getAllByTestId("activity-delete");
    await expect(buttons).toHaveLength(4);
    const [first] = buttons;
    const summary = first?.closest("details")?.querySelector("summary");
    if (!first || !summary) throw new Error("no delete button");
    await userEvent.click(summary);
    await userEvent.click(first);
    await userEvent.click(
      canvas.getByRole("button", { name: "Confirm delete" }),
    );
    await waitFor(() =>
      expect(canvas.getAllByTestId("activity-entry")).toHaveLength(6),
    );
  },
};

/** A project nobody has changed through the server yet. */
export const Empty: Story = {
  tags: ["no-vrt"],
  args: {
    projectId: "ada/drone",
    client: new ActivityClient({
      fetch: makeFakeActivityServer().fetch,
      headers: () => ({}),
    }),
  },
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByText("Nothing has happened yet."),
    ).toBeInTheDocument();
  },
};

/** A long history reads a page at a time. */
export const ShowOlder: Story = {
  tags: ["no-vrt"],
  args: {
    projectId: "ada/drone",
    client: new ActivityClient({
      fetch: makeFakeActivityServer({ activity, pageSize: 4 }).fetch,
      headers: () => ({}),
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() =>
      expect(canvas.getAllByTestId("activity-entry")).toHaveLength(4),
    );
    await userEvent.click(canvas.getByRole("button", { name: "Show older" }));
    await waitFor(() =>
      expect(canvas.getAllByTestId("activity-entry")).toHaveLength(7),
    );
    await expect(
      canvas.queryByRole("button", { name: "Show older" }),
    ).toBeNull();
  },
};
