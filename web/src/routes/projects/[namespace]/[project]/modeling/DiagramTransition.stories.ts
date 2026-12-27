import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, waitFor } from "storybook/test";
import { blendScenes } from "./blend";
import DiagramCanvasHost from "./DiagramCanvasHost.svelte";
import { type NodeDraft, sceneOf } from "../../../../../testing/sceneOf";
import { buildReadOnlyScene } from "./scene";

// Screenshots of diagram transitions frozen mid-tween. The frame is produced
// by the real blend engine (blendScenes) from two resting scenes, so the
// baseline shows exactly what a viewer sees halfway through a view switch.
const meta = {
  title: "Diagrams/DiagramTransition",
  component: DiagramCanvasHost,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof DiagramCanvasHost>;

export default meta;

type Story = StoryObj<typeof meta>;

// Modelled on the drone example: the flight controller is a small centered
// block in one view and an open container with a top-center title in the
// other, and the GPS label moves from the middle to the top-left corner.
const fc = { id: "drone/fc", label: "flight-controller", icon: "microchip" };
const gps = { id: "drone/gps", label: "gps" };

const overview: NodeDraft[] = [
  { ...fc, box: { x: 40, y: 120, width: 200, height: 100 } },
  { ...gps, box: { x: 320, y: 120, width: 120, height: 80 } },
];
const main: NodeDraft[] = [
  {
    ...fc,
    box: { x: 0, y: 0, width: 500, height: 360, textAlign: "top-center" },
  },
  {
    ...gps,
    box: { x: 560, y: 0, width: 120, height: 80, textAlign: "top-left" },
  },
  {
    id: "drone/fc/mcu",
    label: "mcu",
    parentIndex: 0,
    box: { x: 60, y: 180, width: 130, height: 90 },
  },
  {
    id: "drone/fc/imu",
    label: "imu",
    parentIndex: 0,
    box: { x: 220, y: 180, width: 130, height: 90 },
  },
];

export const LabelsHalfwayThroughViewSwitch: Story = {
  args: {
    scene: blendScenes(
      buildReadOnlyScene(sceneOf({ nodes: overview })),
      buildReadOnlyScene(sceneOf({ nodes: main })),
      0.5,
      // Linear time 80%: the arriving children are half faded in.
      0.8,
    ),
    width: 1140,
    height: 660,
    viewBox: "-40 -40 760 440",
  },
  play: async ({ canvasElement }) => {
    const labels = new Map(
      Array.from(
        canvasElement.querySelectorAll("[data-testid=diagram-node]"),
      ).map((node) => [node.getAttribute("data-node-id"), node]),
    );
    // Both re-aligned labels are mid-slide: drawn in their target's
    // anchor/baseline, between the two resting placements.
    const fc = labels.get("drone/fc")?.querySelector("text");
    const gps = labels.get("drone/gps")?.querySelector("text");
    await expect(fc?.getAttribute("dominant-baseline")).toBe("hanging");
    await expect(gps?.getAttribute("text-anchor")).toBe("start");
    // ...slid (by a translate) down/right from their top placements.
    await waitFor(async () => {
      const slide = (el: SVGTextElement | null | undefined) =>
        el?.transform.baseVal.consolidate()?.matrix;
      await expect(slide(fc)?.f ?? 0).toBeGreaterThan(0);
      await expect(slide(gps)?.e ?? 0).toBeGreaterThan(0);
    });
    // The children arriving with the container are half faded in.
    await expect(
      Number(labels.get("drone/fc/mcu")?.getAttribute("opacity")),
    ).toBeCloseTo(0.5);
  },
};
