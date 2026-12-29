import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { setAccount } from "../../../../../account/accountState.svelte";
import { fakeAccount } from "../../../../../testing/fakeAccountServer";
import {
  fakeComment,
  fakeThread,
  fakeThreadsServer,
} from "../../../../../testing/fakeThreadsServer";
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

/** A ui over a fake server whose replies wait until the story lets each one
 * through (`true`) or fails it (`false`). */
function heldReplies() {
  const server = fakeThreadsServer({
    threads: [fakeThread(1, "main", [fakeComment(1, "Is this enough?")])],
  });
  const waiting: ((ok: boolean) => void)[] = [];
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    if (
      init?.method === "POST" &&
      /\/threads\/\d+\/comments$/.test(
        input instanceof Request ? input.url : input.toString(),
      )
    ) {
      const ok = await new Promise<boolean>((resolve) => waiting.push(resolve));
      if (!ok) return new Response("Try again later", { status: 503 });
    }
    return server.fetch(input, init);
  };
  return {
    ui: new ThreadsUi(
      new ProjectThreads(new ThreadsClient({ fetch, headers: () => ({}) })),
    ),
    answer: async (ok: boolean) => {
      await waitFor(() => expect(waiting).toHaveLength(1));
      waiting.pop()?.(ok);
    },
  };
}

const replies = heldReplies();

/** A reply goes out once, however its popup is closed and opened while it is
 * on its way, and what is written meanwhile or fails to send stays. */
export const ReplyOutlivesItsPopup: Story = {
  args: { ui: replies.ui, view: "main" },
  beforeEach: () => {
    setAccount(fakeAccount("ada", { displayName: "Ada Lovelace" }));
    return () => {
      setAccount(null);
    };
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await replies.ui.store.load("ada/drone");
    const popup = await canvas.findByTestId("thread-preview");
    const box = () => within(popup).getByLabelText("Comment");
    const reply = () => within(popup).getByRole("button", { name: "Reply" });
    const open = async () => {
      await userEvent.click(canvas.getByTestId("thread-pin"));
      await waitFor(() => expect(popup).toBeVisible());
    };
    const close = async () => {
      popup.hidePopover();
      await waitFor(() => expect(popup).not.toBeVisible());
    };
    const write = async (text: string) => {
      await userEvent.click(box());
      await userEvent.keyboard(text);
    };

    await open();
    await write("First reply");
    await userEvent.click(reply());
    await close();
    await open();
    await expect(popup).toHaveTextContent("Sending");
    await write("Second reply");
    await expect(reply()).toBeDisabled();
    await replies.answer(true);
    await waitFor(() =>
      expect(within(popup).getAllByRole("article")).toHaveLength(2),
    );
    await expect(within(popup).getAllByRole("article")[1]).toHaveTextContent(
      "First reply",
    );
    await expect(box()).toHaveTextContent("Second reply");

    await userEvent.click(reply());
    await close();
    await replies.answer(false);
    await open();
    await expect(await within(popup).findByRole("alert")).toHaveTextContent(
      "Try again later",
    );
    await expect(box()).toHaveTextContent("Second reply");
    await userEvent.click(reply());
    await replies.answer(true);
    await waitFor(() =>
      expect(within(popup).getAllByRole("article")).toHaveLength(3),
    );
    await expect(within(popup).queryByRole("alert")).toBeNull();
    await expect(box()).toHaveTextContent("");
    await expect(canvas.getByTestId("thread-pin-count")).toHaveTextContent("3");
  },
};

/** Ctrl+Enter sends a new thread's first comment, and the popup goes on as
 * the thread's; a new thread with text can also be thrown away. */
const fresh = new ThreadsUi(
  new ProjectThreads(
    new ThreadsClient({
      fetch: fakeThreadsServer({ threads: [] }).fetch,
      headers: () => ({}),
    }),
  ),
);

export const SendOrDiscardANewThread: Story = {
  args: { ui: fresh, view: "main" },
  beforeEach: () => {
    setAccount(fakeAccount("ada", { displayName: "Ada Lovelace" }));
    return () => {
      setAccount(null);
    };
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const ui = fresh;
    await ui.store.load("ada/drone");
    const start = async (x: number) => {
      ui.place(
        { at: { x, y: 40 }, node: null, connection: null },
        "drone",
        "main",
      );
      return await waitFor(() => {
        const popup = canvas
          .getAllByTestId("thread-preview")
          .find((p) => p.matches(":popover-open"));
        if (!popup) throw new Error("no open popup");
        if (document.activeElement !== within(popup).getByLabelText("Comment"))
          throw new Error("the box is not focused");
        return { popup };
      });
    };

    const first = await start(320);
    await userEvent.keyboard("Is this enough?");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() =>
      expect(within(first.popup).getByRole("article")).toHaveTextContent(
        "Is this enough?",
      ),
    );
    await expect(
      within(first.popup).getByRole("button", { name: "Reply" }),
    ).toBeVisible();
    await expect(
      within(first.popup).getByLabelText("Comment"),
    ).toHaveTextContent("");
    await expect(canvas.getAllByTestId("thread-pin")).toHaveLength(1);

    const second = await start(480);
    await userEvent.keyboard("Never mind");
    await userEvent.click(
      within(second.popup).getByRole("button", { name: "Discard" }),
    );
    await waitFor(() =>
      expect(canvas.getAllByTestId("thread-pin")).toHaveLength(1),
    );
  },
};
