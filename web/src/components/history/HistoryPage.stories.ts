import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, waitFor, within } from "storybook/test";
import HistoryPage from "./HistoryPage.svelte";
import { HistoryClient } from "../../history/history";
import {
  fakeBaseline,
  fakeHistoryServer,
  fakeRevision,
} from "../../testing/fakeHistoryServer";

/** Opens the editing session holding `element`, if it is closed. */
async function openSession(element: HTMLElement): Promise<void> {
  const details = element.closest("details");
  const summary = details?.querySelector("summary");
  if (details && summary && !details.open) await userEvent.click(summary);
  // The panel eases open: wait until it can be used.
  await waitFor(() => expect(element).toBeVisible());
}

// A project's History page over a fake database-mode server: editing
// sessions of revisions, newest first, with baselines as markers.
const grace = { handle: "grace", displayName: "Grace Hopper" };

const revisions = [
  fakeRevision(7, {
    hold: "c",
    details: { label: "Connect components", files: { changed: ["main.hcl"] } },
  }),
  fakeRevision(6, {
    hold: "c",
    details: { label: "Move node", files: { changed: ["views/main.hcl"] } },
  }),
  fakeRevision(5, {
    hold: "b",
    author: grace,
    authorName: "Grace Hopper via claude-code",
    via: "mcp",
    agent: true,
    client: "claude-code",
    details: { tool: "edit_file", files: { changed: ["main.hcl"] } },
  }),
  fakeRevision(4, {
    hold: "a",
    details: { label: "Add component", files: { changed: ["main.hcl"] } },
  }),
  fakeRevision(3, {
    hold: "a",
    details: {
      label: "New view",
      files: { added: ["views/power.hcl"] },
    },
  }),
  fakeRevision(2, { hold: "a", details: { label: "Rename component" } }),
  fakeRevision(1, { hold: "a", details: { files: { added: ["main.hcl"] } } }),
];

const baselines = [
  fakeBaseline("CDR", 5, { description: "Critical design review" }),
  fakeBaseline("PDR", 2, { description: "Preliminary design review" }),
];

/** A client over a fresh fake server holding the history above. */
function client(withBaselines = baselines): HistoryClient {
  return new HistoryClient({
    fetch: fakeHistoryServer({ revisions, baselines: withBaselines }).fetch,
    headers: () => ({}),
  });
}

const meta = {
  title: "Components/History/HistoryPage",
  component: HistoryPage,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof HistoryPage>;

export default meta;

type Story = StoryObj<typeof meta>;

/** An Owner: every action, baselines with markers on their revisions. */
export const Owner: Story = {
  args: { projectId: "ada/drone", role: "owner", client: client() },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() =>
      expect(canvas.getAllByTestId("revision-row")).toHaveLength(7),
    );
    // Three editing sessions: Ada's two and the agent's one in between.
    await expect(canvas.getAllByTestId("revision-group")).toHaveLength(3);
    await expect(canvas.getAllByTestId("baseline-row")).toHaveLength(2);
    await expect(canvas.getAllByTestId("baseline-marker")).toHaveLength(2);
    await expect(
      canvas.getAllByRole("button", { name: "Delete" }),
    ).toHaveLength(2);
    // Revisions and files stay tucked away until a session is opened.
    const first = canvas.getAllByTestId("revision-row")[0];
    if (first === undefined) throw new Error("no revision");
    await expect(first).not.toBeVisible();
    await openSession(first);
    await expect(first).toBeVisible();
    // Keep the focus ring of that click out of the screenshot.
    (document.activeElement as HTMLElement | null)?.blur();
  },
};

/**
 * A Viewer opens and compares, but neither restores nor baselines: a note
 * says why, and the latest revision has no (empty) menu.
 */
export const Viewer: Story = {
  args: { projectId: "ada/drone", role: "viewer", client: client([]) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() =>
      expect(canvas.getAllByTestId("revision-row")).toHaveLength(7),
    );
    await expect(canvas.queryAllByText("Restore this revision")).toHaveLength(
      0,
    );
    await expect(canvas.queryAllByText("Create a baseline here")).toHaveLength(
      0,
    );
    await expect(canvas.queryByRole("button", { name: "Delete" })).toBeNull();
    await expect(
      canvas.getAllByRole("link", { name: "View" }).length,
    ).toBeGreaterThan(0);
    await expect(canvas.getByTestId("baseline-viewer-note")).toHaveTextContent(
      "Only editors can create baselines",
    );
    await expect(
      canvas.queryByRole("button", { name: "More for revision 7" }),
    ).toBeNull();
    const second = canvas.getAllByTestId("revision-row")[1];
    if (second === undefined) throw new Error("no second revision");
    await openSession(second);
    await expect(
      canvas.getByRole("button", { name: "More for revision 6" }),
    ).toBeVisible();
  },
};

/** An Editor names a revision as a baseline. */
export const CreateBaseline: Story = {
  args: { projectId: "ada/drone", role: "editor", client: client() },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() =>
      expect(canvas.getAllByTestId("revision-row")).toHaveLength(7),
    );
    const rows = canvas.getAllByTestId("revision-row");
    const row = rows[3];
    if (row === undefined) throw new Error("no fourth revision");
    await openSession(row);
    // The menu opens on focus, which a panel still easing open refuses.
    const more = within(row).getByRole("button", {
      name: "More for revision 4",
    });
    await waitFor(async () => {
      await userEvent.click(more);
      await expect(more).toHaveFocus();
    });
    await userEvent.click(
      await within(row).findByRole("button", {
        name: "Create a baseline here",
      }),
    );
    const form = canvas.getByTestId("baseline-form");
    await expect(form).toHaveTextContent("revision 4");
    await userEvent.type(within(form).getByLabelText("Name"), "SRR");
    await userEvent.click(
      within(form).getByRole("button", { name: "Create baseline" }),
    );
    await waitFor(() =>
      expect(canvas.getAllByTestId("baseline-row")).toHaveLength(3),
    );
  },
};

/** No history to show: folder mode or the browser alone. */
export const NoHistory: Story = {
  args: { projectId: "local/drone", role: null, available: false },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByText("No history here"),
    ).toBeInTheDocument();
  },
};
