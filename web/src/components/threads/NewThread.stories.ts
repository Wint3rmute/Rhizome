import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, waitFor, within } from "storybook/test";
import NewThread from "./NewThread.svelte";
import { ProjectThreads } from "../../threads/projectThreads.svelte";
import { ThreadsClient } from "../../threads/threads";
import { ThreadsUi } from "../../threads/threadsUi.svelte";
import { fakeThreadsServer } from "../../testing/fakeThreadsServer";

// The dialog for the first comment of a new thread. The e2e tests run the
// production build; this also covers what only Svelte's development build
// checks.
const store = new ProjectThreads(
  new ThreadsClient({
    fetch: fakeThreadsServer({ threads: [] }).fetch,
    headers: () => ({}),
  }),
);
const ui = new ThreadsUi(store);

const meta = {
  title: "Components/Threads/NewThread",
  component: NewThread,
  tags: ["no-vrt"],
} satisfies Meta<typeof NewThread>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Choosing a spot opens the dialog; sending starts the thread. */
export const StartThread: Story = {
  args: { ui, view: "main" },
  play: async ({ canvasElement }) => {
    await store.load("ada/drone");
    ui.place({ at: { x: 0, y: 0 }, node: null, connection: null }, "drone");
    const canvas = within(canvasElement);
    const dialog = await canvas.findByRole("dialog", { name: "New comment" });
    await userEvent.type(
      within(dialog).getByLabelText("Comment"),
      "Is this enough?",
    );
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Start thread" }),
    );
    await waitFor(() => expect(canvas.queryByRole("dialog")).toBeNull());
    await expect(store.threads).toHaveLength(1);
  },
};
