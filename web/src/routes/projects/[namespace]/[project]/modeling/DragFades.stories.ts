import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, waitFor } from "storybook/test";
import { storyProject } from "../../../../../storyProject";
import {
  canvasOf,
  centerOf,
  pinCanvasSize,
  placedNode,
  rectOf,
} from "./diagramStoryCanvas";
import ModelingPage from "./ModelingPage.svelte";

// A component held in a drag for half a second turns see-through, with the
// parent it sits in, so that what lies under it shows. A short drag, and the
// components that are not dragged, stay solid.
const node = (path: string, x: number, y: number, w: number, h: number) =>
  `  node "${path}" {\n    x = ${String(x)}\n    y = ${String(y)}\n    width = ${String(w)}\n    height = ${String(h)}\n  }\n`;
const project = storyProject("Drag fades", {
  "main.hcl": `component "box" {
  leaf = true
}

component "case" {
  instance "board" { source = "box" }
}

system "rig" {
  instance "shell" { source = "case" }
  instance "lamp" { source = "box" }
}
`,
  "views/rig.hcl": `view "rig" {
  system = "rig"
${node("rig/shell", 100, 150, 400, 300)}${node("rig/shell/board", 200, 250, 160, 100)}${node("rig/lamp", 700, 250, 160, 100)}}
`,
});

const meta = {
  title: "Pages/Diagrams/Drag Fades",
  component: ModelingPage,
  parameters: { layout: "fullscreen" },
  tags: ["no-vrt"],
  args: { projectId: project.id },
  loaders: [() => project.seed()],
} satisfies Meta<typeof ModelingPage>;

export default meta;
type Story = StoryObj<typeof meta>;

export const OnlyHeldDragsFade: Story = {
  play: async ({ canvasElement }) => {
    await pinCanvasSize(canvasElement);
    const user = userEvent.setup();
    const canvas = canvasOf(canvasElement);
    const faded = (label: string) =>
      placedNode(canvasElement, label)
        .closest('[data-testid="diagram-node"]')
        ?.querySelector('[data-testid="diagram-node-box"]')
        ?.getAttribute("fill-opacity") === "0.3";
    const press = async (label: string, dx: number) => {
      const from = centerOf(rectOf(placedNode(canvasElement, label)));
      await user.click(placedNode(canvasElement, label));
      await user.pointer([
        {
          target: placedNode(canvasElement, label),
          coords: { clientX: from.x, clientY: from.y },
        },
        "[MouseLeft>]",
        { target: canvas, coords: { clientX: from.x + dx, clientY: from.y } },
      ]);
    };
    const release = () => user.pointer("[/MouseLeft]");

    // Let go at once, the lamp never fades.
    await press("lamp", 40);
    await expect(faded("lamp")).toBe(false);
    await release();
    await expect(faded("lamp")).toBe(false);

    // Held, the board fades after a moment, and so does the shell it sits
    // in. The lamp, which is not dragged, stays solid.
    await press("board", 40);
    await expect(faded("board")).toBe(false);
    await waitFor(() => expect(faded("board")).toBe(true), { timeout: 3000 });
    await expect(faded("shell")).toBe(true);
    await expect(faded("lamp")).toBe(false);
    await release();
    await waitFor(() => expect(faded("board")).toBe(false));
    await expect(faded("shell")).toBe(false);
  },
};
