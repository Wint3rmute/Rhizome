import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, within } from "storybook/test";
import PresenceAvatars from "./PresenceAvatars.svelte";
import type { ProjectViewer } from "../collab/projectLock.svelte";

// Who else has the project open, as the navbar shows it. The lists are
// fixed, so the checks never depend on a live socket. No screenshots:
// these are interaction checks only, to keep VRT rendering cheap.
const grace: ProjectViewer = {
  name: "Grace Hopper",
  guest: false,
  view: "Modeling › drone.hcl",
  hidden: false,
  holding: true,
};
const alan: ProjectViewer = {
  name: "Alan Turing",
  guest: false,
  view: "Code › main.hcl",
  hidden: false,
  holding: false,
};
const visitor: ProjectViewer = {
  name: "Wandering Owl",
  guest: true,
  view: "Overview",
  hidden: true,
  holding: false,
};
const edsger: ProjectViewer = {
  name: "Edsger Dijkstra",
  guest: false,
  view: null,
  hidden: false,
  holding: false,
};

const meta = {
  title: "Overview/PresenceAvatars",
  component: PresenceAvatars,
  tags: ["no-vrt"],
  args: { viewers: [grace] },
} satisfies Meta<typeof PresenceAvatars>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Puts the avatars top-right, where the navbar has them. */
function dock(canvasElement: HTMLElement): void {
  canvasElement.style.display = "flex";
  canvasElement.style.justifyContent = "flex-end";
  canvasElement.style.alignItems = "flex-start";
  canvasElement.style.height = "22rem";
  // The navbar's height, which the button fills.
  const cell = canvasElement.querySelector<HTMLElement>(
    '[data-testid="presence"]',
  );
  if (cell !== null) cell.style.height = "2.5rem";
  canvasElement.style.padding = "0.5rem";
  canvasElement.style.background = "var(--color-base-100)";
}

// One other person, holding the lock: a ring marks them.
export const OnePerson: Story = {
  play: async ({ canvasElement }) => {
    dock(canvasElement);
    const avatar = within(canvasElement).getByTestId("presence-avatar");
    await expect(avatar).toHaveAttribute("data-holding", "true");
    await expect(avatar).toHaveAttribute(
      "title",
      "Grace Hopper · Modeling › drone.hcl · editing",
    );
  },
};

// Three shown, the fourth as "+1"; the guest in the background is dimmed.
export const Crowd: Story = {
  args: { viewers: [grace, alan, visitor, edsger] },
  play: async ({ canvasElement }) => {
    dock(canvasElement);
    const canvas = within(canvasElement);
    await expect(canvas.getAllByTestId("presence-avatar")).toHaveLength(3);
    await expect(canvas.getByTestId("presence-more")).toHaveTextContent("+1");
  },
};

// The list everyone is in, with what they have open.
export const ListOpen: Story = {
  args: { viewers: [grace, alan, visitor, edsger] },
  play: async ({ canvasElement }) => {
    dock(canvasElement);
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: "Also viewing: 4 people" }),
    );
    const rows = canvas.getAllByTestId("presence-row");
    await expect(rows).toHaveLength(4);
    await expect(rows[2]).toHaveTextContent("guest");
    await expect(rows[2]).toHaveTextContent("Away");
    await expect(rows[0]).toHaveTextContent("Editing");
  },
};

// Nobody else: nothing at all.
export const Alone: Story = {
  args: { viewers: [] },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).queryByTestId("presence"),
    ).not.toBeInTheDocument();
  },
};
