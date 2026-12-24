import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { setAccount } from "../../../../../account/accountState.svelte";
import { fakeAccount } from "../../../../../testing/fakeAccountServer";
import { fakeThreadsServer } from "../../../../../testing/fakeThreadsServer";
import { ProjectThreads } from "../../../../../threads/projectThreads.svelte";
import { ThreadsClient } from "../../../../../threads/threads";
import { ThreadsUi } from "../../../../../threads/threadsUi.svelte";
import ThreadPinsHost from "./ThreadPinsHost.svelte";

// Starting a thread on a diagram. The e2e tests run the production build;
// this also covers what only Svelte's development build checks.
const ui = new ThreadsUi(
  new ProjectThreads(
    new ThreadsClient({
      fetch: fakeThreadsServer({ threads: [] }).fetch,
      headers: () => ({}),
    }),
  ),
);

const meta = {
  title: "Pages/Modeling/ThreadPins",
  component: ThreadPinsHost,
  tags: ["no-vrt"],
} satisfies Meta<typeof ThreadPinsHost>;

export default meta;

type Story = StoryObj<typeof meta>;

/** The pin and its popup are there at once; the first comment fills them. */
export const StartThread: Story = {
  args: { ui, view: "main" },
  beforeEach: () => {
    setAccount(fakeAccount("ada", { displayName: "Ada Lovelace" }));
    return () => {
      setAccount(null);
    };
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await ui.store.load("ada/drone");
    ui.place(
      { at: { x: 320, y: 40 }, node: null, connection: null },
      "drone",
      "main",
    );
    const popup = await canvas.findByTestId("thread-preview");
    await waitFor(() =>
      expect(within(popup).getByLabelText("Comment")).toHaveFocus(),
    );
    await expect(within(popup).queryByRole("article")).toBeNull();
    await userEvent.keyboard("Is this enough?");
    await userEvent.click(
      within(popup).getByRole("button", { name: "Comment" }),
    );
    await waitFor(() =>
      expect(within(popup).getByRole("article")).toHaveTextContent(
        "Is this enough?",
      ),
    );
    await expect(canvas.getAllByTestId("thread-pin")).toHaveLength(1);
    await expect(popup).toBeVisible();
  },
};
