import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, waitFor, within } from "storybook/test";
import ThreadsPanel from "./ThreadsPanel.svelte";
import { SharingClient } from "../../account/sharing";
import { ThreadsClient } from "../../threads/threads";
import { ProjectThreads } from "../../threads/projectThreads.svelte";
import { fakeAccount } from "../../testing/fakeAccountServer";
import { makeFakeSharingServer } from "../../testing/fakeSharingServer";
import {
  GRACE,
  fakeComment,
  fakeThread,
  fakeThreadsServer,
} from "../../testing/fakeThreadsServer";

// The threads of the open view, beside the Modeling or Explore canvas, over a
// fake database-mode server: the list (open first, resolved behind a toggle),
// one thread with its replies, and a new thread being started.
const threads = [
  fakeThread(
    1,
    "main",
    [
      fakeComment(
        1,
        "Is the **battery** big enough for 20 minutes of flight?",
        {
          author: GRACE,
        },
      ),
      fakeComment(2, "@grace I think so: 5000 mAh at ~12 A average."),
      fakeComment(3, "", { body: null, deletedAt: "2026-12-13T10:04:00Z" }),
      fakeComment(4, "Let's measure it on the bench first.", {
        author: GRACE,
        editedAt: "2026-12-13T10:05:00Z",
      }),
    ],
    {
      anchor: {
        kind: "node",
        node: "drone/battery",
        fx: 0.5,
        fy: 0.5,
        x: 0,
        y: 0,
      },
    },
  ),
  fakeThread(5, "main", [fakeComment(5, "Rename *link* to telemetry?")], {
    outdated: true,
  }),
  fakeThread(6, "main", [fakeComment(6, "Motor wiring looks done.")], {
    resolvedAt: "2026-12-13T11:00:00.000Z",
    resolvedBy: GRACE,
  }),
  fakeThread(7, "power", [fakeComment(7, "Not on this view.")]),
];

/** A store over a fresh fake server holding `seed`, loading. */
function store(seed = threads): ProjectThreads {
  const loaded = new ProjectThreads(
    new ThreadsClient({
      fetch: fakeThreadsServer({ threads: seed }).fetch,
      headers: () => ({}),
    }),
  );
  void loaded.load("ada/drone");
  return loaded;
}

const sharing = new SharingClient({
  fetch: makeFakeSharingServer({
    me: fakeAccount("ada", { displayName: "Ada Lovelace" }),
    users: [fakeAccount("grace", { displayName: "Grace Hopper" })],
  }).fetch,
  headers: () => ({}),
});

const meta = {
  title: "Components/Threads/ThreadsPanel",
  component: ThreadsPanel,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof ThreadsPanel>;

export default meta;

type Story = StoryObj<typeof meta>;

/** The open threads of the view; the resolved one waits behind the checkbox. */
export const List: Story = {
  args: {
    view: "main",
    store: store(),
    me: "ada",
    canComment: true,
    sharing,
    onClose: () => undefined,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() =>
      expect(canvas.getAllByTestId("thread-row")).toHaveLength(2),
    );
    await expect(canvas.getByText("Outdated")).toBeVisible();
    await expect(
      canvas.getByRole("checkbox", { name: "Show resolved" }),
    ).not.toBeChecked();
  },
};

/** Showing resolved threads too. */
export const WithResolved: Story = {
  args: { ...List.args, store: store() },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() =>
      expect(canvas.getAllByTestId("thread-row")).toHaveLength(2),
    );
    await userEvent.click(
      canvas.getByRole("checkbox", { name: "Show resolved" }),
    );
    await expect(canvas.getAllByTestId("thread-row")).toHaveLength(3);
    await expect(canvas.getByText("Resolved")).toBeVisible();
  },
};

/** One thread: replies, a deleted comment, and Ada's own to edit. */
export const OpenThread: Story = {
  args: {
    ...List.args,
    store: store(),
    selectedId: 1,
    thenHref: () => "#then",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() =>
      expect(canvas.getAllByTestId("thread-comment")).toHaveLength(4),
    );
    await expect(canvas.getByText("As it was then")).toBeVisible();
    await expect(canvas.getByRole("button", { name: /Resolve/ })).toBeVisible();
  },
};

/** Replying adds the comment to the thread. */
export const Reply: Story = {
  args: { ...OpenThread.args, store: store() },
  tags: ["no-vrt"],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() =>
      expect(canvas.getAllByTestId("thread-comment")).toHaveLength(4),
    );
    await userEvent.type(canvas.getByLabelText("Comment"), "On it");
    await userEvent.click(canvas.getByRole("button", { name: "Reply" }));
    await waitFor(() =>
      expect(canvas.getAllByTestId("thread-comment")).toHaveLength(5),
    );
    await userEvent.click(canvas.getByRole("button", { name: /Resolve/ }));
    await waitFor(() => expect(canvas.getByText("Resolved")).toBeVisible());
  },
};

/** A spot was clicked on a node: the first comment of the new thread. */
export const NewThread: Story = {
  args: {
    ...List.args,
    store: store(),
    pending: {
      kind: "node",
      node: "drone/motor",
      fx: 0.2,
      fy: 0.4,
      x: 0,
      y: 0,
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByTestId("new-thread-form")).toBeVisible();
    await expect(canvas.getByText("On drone/motor")).toBeVisible();
    await userEvent.type(canvas.getByLabelText("Comment"), "Hi @gr");
    await waitFor(() =>
      expect(canvas.getByTestId("mention-suggestions")).toBeVisible(),
    );
    await expect(canvas.getByText("Grace Hopper")).toBeVisible();
  },
};

/** A visitor who may not comment reads, but starts nothing. */
export const ReadOnlyEmpty: Story = {
  args: {
    view: "main",
    store: store([]),
    me: null,
    canComment: false,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() =>
      expect(canvas.getByTestId("no-threads")).toHaveTextContent(
        "No threads on this view yet.",
      ),
    );
    await expect(
      canvas.getByRole("checkbox", { name: "Show resolved" }),
    ).toBeVisible();
    await expect(canvas.queryByTestId("new-thread")).toBeNull();
  },
};
