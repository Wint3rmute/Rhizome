import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { storyProject } from "../../../../../storyProject";
import {
  canvasOf,
  centerOf,
  nodeOrigin,
  noteGroup,
  noteHitBox,
  pinCanvasSize,
  placedNode,
  rectOf,
} from "./diagramStoryCanvas";
import ModelingPage from "./ModelingPage.svelte";

// A selection of several components, or of components and notes, moves as
// one: by arrow keys and by dragging any part of it.
const project = storyProject("Selection moves", {
  "main.hcl": `component "box" {
  leaf = true
}

system "rig" {
  instance "lamp" { source = "box" }
  instance "fan" { source = "box" }
}
`,
  "views/rig.hcl": `view "rig" {
  system = "rig"
  node "rig/lamp" {
    x = 200
    y = 200
    width = 160
    height = 100
  }
  node "rig/fan" {
    x = 520
    y = 120
    width = 160
    height = 100
  }
  annotation {
    x    = 200
    y    = 440
    text = "Spare note"
  }
}
`,
});

const meta = {
  title: "Pages/Diagrams/Selection Moves",
  component: ModelingPage,
  parameters: { layout: "fullscreen" },
  tags: ["no-vrt"],
  args: { projectId: project.id, requestedView: "rig.hcl" },
  loaders: [() => project.seed()],
} satisfies Meta<typeof ModelingPage>;

export default meta;
type Story = StoryObj<typeof meta>;

interface Point {
  x: number;
  y: number;
}

async function open(canvasElement: HTMLElement) {
  await pinCanvasSize(canvasElement);
  const page = within(canvasElement);
  const user = userEvent.setup();
  const note = () => noteHitBox(page.getByText("Spare note"));
  const where = {
    lamp: () => nodeOrigin(placedNode(canvasElement, "lamp")),
    fan: () => nodeOrigin(placedNode(canvasElement, "fan")),
    note: () => nodeOrigin(noteGroup(page.getByText("Spare note"))),
  };
  const all = (): Record<keyof typeof where, Point> => ({
    lamp: where.lamp(),
    fan: where.fan(),
    note: where.note(),
  });
  /** How far each moved since `before`. */
  const moved = (before: Record<keyof typeof where, Point>) => {
    const now = all();
    const delta = (key: keyof typeof where) => ({
      x: now[key].x - before[key].x,
      y: now[key].y - before[key].y,
    });
    return { lamp: delta("lamp"), fan: delta("fan"), note: delta("note") };
  };
  const drag = async (target: Element, dx: number, dy: number) => {
    const from = centerOf(rectOf(target));
    const canvas = canvasOf(canvasElement);
    await user.pointer([
      { target, coords: { clientX: from.x, clientY: from.y } },
      "[MouseLeft>]",
      {
        target: canvas,
        coords: { clientX: from.x + dx / 2, clientY: from.y + dy / 2 },
      },
      {
        target: canvas,
        coords: { clientX: from.x + dx, clientY: from.y + dy },
      },
      "[/MouseLeft]",
    ]);
  };
  const shiftClick = async (target: Element) => {
    await user.keyboard("{Shift>}");
    await user.click(target);
    await user.keyboard("{/Shift}");
  };
  await waitFor(() => placedNode(canvasElement, "fan"));
  await user.click(page.getByRole("button", { name: "Snap", pressed: true }));
  return { page, user, note, all, moved, drag, shiftClick };
}

/** Arrow keys move two components together, keeping their offset. */
export const TwoComponents: Story = {
  play: async ({ canvasElement }) => {
    const { page, user, all, moved, shiftClick } = await open(canvasElement);
    await user.click(placedNode(canvasElement, "lamp"));
    await shiftClick(placedNode(canvasElement, "fan"));
    await expect(
      await page.findByText("2 components selected."),
    ).toBeInTheDocument();
    const before = all();
    await user.keyboard("{ArrowRight}{ArrowUp}");
    const delta = moved(before);
    await expect(delta.lamp).toEqual({ x: 10, y: -10 });
    await expect(delta.fan).toEqual({ x: 10, y: -10 });
    await expect(delta.note).toEqual({ x: 0, y: 0 });
  },
};

/** A component and a note move together by arrow, also after a right
 * click on the component, and by dragging either of them. */
export const ComponentAndNote: Story = {
  play: async ({ canvasElement }) => {
    const { page, user, note, all, moved, drag, shiftClick } =
      await open(canvasElement);
    const lamp = () => placedNode(canvasElement, "lamp");
    await user.click(lamp());
    await shiftClick(note());

    let before = all();
    await user.keyboard("{ArrowRight}");
    let delta = moved(before);
    await expect(delta.lamp).toEqual({ x: 10, y: 0 });
    await expect(delta.note).toEqual({ x: 10, y: 0 });
    await expect(delta.fan).toEqual({ x: 0, y: 0 });

    await user.pointer({ target: lamp(), keys: "[MouseRight]" });
    await waitFor(() =>
      expect(page.getByTestId("context-menu")).toBeInTheDocument(),
    );
    await user.keyboard("{Escape}");
    await waitFor(() => expect(page.queryByTestId("context-menu")).toBeNull());
    before = all();
    await user.keyboard("{ArrowRight}");
    delta = moved(before);
    await expect(delta.lamp).toEqual({ x: 10, y: 0 });
    await expect(delta.note).toEqual({ x: 10, y: 0 });

    for (const [grab, dx, dy] of [
      [note(), 80, 40],
      [lamp(), -60, 30],
    ] as const) {
      before = all();
      await drag(grab, dx, dy);
      delta = moved(before);
      await expect(delta.lamp.x).not.toBe(0);
      await expect(Math.sign(delta.lamp.x)).toBe(Math.sign(dx));
      await expect(delta.note).toEqual(delta.lamp);
      await expect(delta.fan).toEqual({ x: 0, y: 0 });
    }
  },
};
