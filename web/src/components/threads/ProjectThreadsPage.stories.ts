import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, waitFor, within } from "storybook/test";
import ProjectThreadsPage from "./ProjectThreadsPage.svelte";
import { ThreadsClient } from "../../threads/threads";
import { ProjectThreads } from "../../threads/projectThreads.svelte";
import {
  GRACE,
  fakeComment,
  fakeThread,
  fakeThreadsServer,
} from "../../testing/fakeThreadsServer";

// Every thread of a project, grouped by view, over a fake database-mode
// server. Each row leads to its thread in Modeling.
const threads = [
  fakeThread(1, "main", [
    fakeComment(1, "Is the battery big enough?", { author: GRACE }),
    fakeComment(2, "Yes, measured on the bench."),
  ]),
  fakeThread(3, "main", [fakeComment(3, "Rename link to telemetry?")], {
    outdated: true,
  }),
  fakeThread(4, "power", [fakeComment(4, "Add a fuse here")], {
    resolvedAt: "2026-12-13T11:00:00.000Z",
    resolvedBy: GRACE,
  }),
  fakeThread(5, "power", [fakeComment(5, "Which connector is this?")]),
];

function store(seed = threads): ProjectThreads {
  return new ProjectThreads(
    new ThreadsClient({
      fetch: fakeThreadsServer({ threads: seed }).fetch,
      headers: () => ({}),
    }),
  );
}

const meta = {
  title: "Components/Threads/ProjectThreadsPage",
  component: ProjectThreadsPage,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof ProjectThreadsPage>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Open threads by view; the resolved one waits behind the toggle. */
export const Default: Story = {
  args: { projectId: "ada/drone", available: true, store: store() },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() =>
      expect(canvas.getAllByTestId("threads-view-group")).toHaveLength(2),
    );
    await expect(canvas.getAllByTestId("project-thread-row")).toHaveLength(3);
    await expect(
      canvas.getAllByTestId("project-thread-row")[0],
    ).toHaveAttribute("href", expect.stringContaining("modeling?thread=1"));
    await userEvent.click(canvas.getByLabelText("Show 1 resolved"));
    await expect(canvas.getAllByTestId("project-thread-row")).toHaveLength(4);
  },
};

/** A project with no threads yet. */
export const Empty: Story = {
  args: { projectId: "ada/drone", available: true, store: store([]) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() =>
      expect(canvas.getByText("No threads yet")).toBeVisible(),
    );
  },
};

/** Folder mode keeps no threads. */
export const FolderMode: Story = {
  args: { projectId: "local/drone", available: false, store: store([]) },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByText("No threads here"),
    ).toBeVisible();
  },
};
