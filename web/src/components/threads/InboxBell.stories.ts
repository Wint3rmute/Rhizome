import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, waitFor, within } from "storybook/test";
import InboxBell from "./InboxBell.svelte";
import { ThreadsClient } from "../../threads/threads";
import {
  fakeNotification,
  fakeThreadsServer,
} from "../../testing/fakeThreadsServer";

// The bell in the navbar and its inbox over a fake database-mode server:
// mentions, replies in your threads and new roles, newest first. Each story
// opens the menu with daisyUI's `dropdown-open` class, as AccountMenu's do.
function client(
  notifications = [
    fakeNotification(4, "mention", {
      event: {
        ...fakeNotification(4, "mention").event,
        payload: {
          thread: 1,
          view: "main",
          excerpt: "@ada is the battery big enough for 20 minutes?",
        },
      },
    }),
    fakeNotification(3, "reply"),
    fakeNotification(2, "member", { read: true }),
    fakeNotification(1, "reply", { read: true }),
  ],
): ThreadsClient {
  return new ThreadsClient({
    fetch: fakeThreadsServer({ notifications }).fetch,
    headers: () => ({}),
  });
}

async function openMenu(canvasElement: HTMLElement): Promise<HTMLElement> {
  const inbox = within(canvasElement).getByTestId("inbox");
  inbox.classList.add("dropdown-open");
  const menu = within(inbox).getByTestId("inbox-menu");
  await waitFor(() => expect(menu).toBeVisible());
  return menu;
}

const meta = {
  title: "Components/Threads/InboxBell",
  component: InboxBell,
  parameters: { layout: "centered" },
} satisfies Meta<typeof InboxBell>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Two unread: a mention and a reply, above what was read. */
export const Unread: Story = {
  args: { client: client(), live: false },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() =>
      expect(canvas.getByTestId("inbox-unread")).toHaveTextContent("2"),
    );
    const menu = within(await openMenu(canvasElement));
    await expect(menu.getAllByTestId("inbox-item")).toHaveLength(4);
    await expect(
      menu.getByText("Grace Hopper mentioned you on main"),
    ).toBeVisible();
    await expect(
      menu.getByText("Grace Hopper made you an editor"),
    ).toBeVisible();
  },
};

/** Marking everything read clears the badge. */
export const MarkAllRead: Story = {
  args: { client: client(), live: false },
  tags: ["no-vrt"],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() =>
      expect(canvas.getByTestId("inbox-unread")).toBeVisible(),
    );
    const menu = within(await openMenu(canvasElement));
    await userEvent.click(menu.getByRole("button", { name: "Mark all read" }));
    await waitFor(() =>
      expect(canvas.queryByTestId("inbox-unread")).toBeNull(),
    );
  },
};

/** Nothing yet. */
export const Empty: Story = {
  args: { client: client([]), live: false },
  play: async ({ canvasElement }) => {
    const menu = within(await openMenu(canvasElement));
    await waitFor(() => expect(menu.getByTestId("inbox-empty")).toBeVisible());
  },
};
