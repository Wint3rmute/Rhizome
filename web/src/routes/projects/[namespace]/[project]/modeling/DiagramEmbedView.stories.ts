import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, within } from "storybook/test";
import { type SceneDraft, sceneOf } from "../../../../../testing/sceneOf";
import DiagramEmbedView from "./DiagramEmbedView.svelte";
import { buildReadOnlyScene } from "./scene";

const meta = {
  title: "Diagrams/DiagramEmbedView",
  component: DiagramEmbedView,
  parameters: {
    layout: "fullscreen",
  },
} satisfies Meta<typeof DiagramEmbedView>;

export default meta;

type Story = StoryObj<typeof meta>;

const sample: SceneDraft = {
  nodes: [
    { label: "sensor", box: { x: 40, y: 60, width: 150, height: 90 } },
    {
      label: "controller",
      box: { x: 260, y: 40, width: 220, height: 160, textAlign: "top-left" },
    },
    { label: "broker", box: { x: 560, y: 60, width: 180, height: 90 } },
  ],
  edges: [
    { from: 0, to: 1, label: "i2c" },
    { from: 1, to: 2, label: "mqtt" },
  ],
};

export const Default: Story = {
  args: {
    scene: buildReadOnlyScene(sceneOf(sample)),
    projectId: "local/demo-project",
    diagramPath: "overview.hcl",
  },
};

// Linked nodes (with a detail view) vs unlinked ones: clicking a linked
// node fires onnodeclick, unlinked nodes stay inert — the embed page wires
// this to in-embed drill-down navigation with a toast fallback.
export const LinkedNavigation: Story = {
  tags: ["no-vrt"],
  args: {
    scene: buildReadOnlyScene(
      sceneOf(sample),
      (node) => node.label !== "controller",
    ),
    projectId: "local/demo-project",
    diagramPath: "overview.hcl",
    onnodeclick: () => {},
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("link", { name: /controller, open detailed view/i }),
    ).toBeInTheDocument();
    await expect(
      canvas.getByRole("link", { name: /sensor, no detailed view/i }),
    ).toBeInTheDocument();
  },
};

// Annotations far outside the node cluster: the zoom-to-fill bounds must
// extend to cover them (and they must actually be rendered), mirroring
// DiagramStaticView's fitted viewport behavior in the interactive embed.
// The far-above note carries Markdown (**bold**) so this storybook also
// exercises styled annotation runs.
export const WithDistantAnnotations: Story = {
  tags: ["no-vrt"],
  args: {
    scene: buildReadOnlyScene(
      sceneOf({
        ...sample,
        notes: [
          { text: "**far above**", x: 300, y: -400, scale: 2 },
          { text: "far below", x: 300, y: 700 },
        ],
      }),
    ),
    projectId: "local/demo-project",
    diagramPath: "overview.hcl",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const bold = await canvas.findByText("far above");
    await expect(bold.getAttribute("font-weight")).toBe("bold");
    await expect(canvas.queryByText("**far above**")).toBeNull();
    await canvas.findByText("far below");
  },
};
