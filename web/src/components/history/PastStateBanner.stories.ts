import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, waitFor, within } from "storybook/test";
import PastStateBanner from "./PastStateBanner.svelte";
import { HistoryClient } from "../../history/history";
import {
  fakeBaseline,
  fakeHistoryServer,
  fakeRevision,
} from "../../testing/fakeHistoryServer";

// The banner above every project page pinned to a past state.
const server = () =>
  fakeHistoryServer({
    revisions: [
      fakeRevision(3),
      fakeRevision(2, { details: { label: "Add pump" } }),
      fakeRevision(1),
    ],
    baselines: [fakeBaseline("PDR baseline", 2)],
  });

const meta = {
  title: "Components/History/PastStateBanner",
  component: PastStateBanner,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof PastStateBanner>;

export default meta;

type Story = StoryObj<typeof meta>;

/** A revision, for someone who may restore it. */
export const Revision: Story = {
  args: {
    projectId: "ada/drone",
    pin: { kind: "revision", revision: 2 },
    canRestore: true,
    client: new HistoryClient({ fetch: server().fetch, headers: () => ({}) }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() =>
      expect(canvas.getByText(/Add pump/)).toBeInTheDocument(),
    );
    await expect(canvas.getByTestId("past-state-title")).toHaveTextContent(
      "Revision 2",
    );
    await expect(canvas.getByTestId("past-state-restore")).toBeInTheDocument();
    await expect(
      canvas.getByRole("link", { name: "Back to latest" }),
    ).toBeVisible();
  },
};

/** A baseline, for a Viewer: no Restore. */
export const Baseline: Story = {
  args: {
    projectId: "ada/drone",
    pin: { kind: "baseline", slug: "pdr-baseline" },
    canRestore: false,
    client: new HistoryClient({ fetch: server().fetch, headers: () => ({}) }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() =>
      expect(canvas.getByTestId("past-state-title")).toHaveTextContent(
        "Baseline PDR baseline · revision 2",
      ),
    );
    await expect(canvas.queryByTestId("past-state-restore")).toBeNull();
  },
};
