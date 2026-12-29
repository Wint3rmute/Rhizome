import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, waitFor, within } from "storybook/test";
import AppContentShell from "../../../../../components/AppContentShell.svelte";
import { type SceneDraft, sceneOf } from "../../../../../testing/sceneOf";
import DiagramEmbedView from "./DiagramEmbedView.svelte";
import { buildReadOnlyScene } from "./scene";

const meta = {
  title: "Diagrams/DiagramEmbedView",
  component: DiagramEmbedView,
  parameters: {
    layout: "fullscreen",
  },
  // The embed page fills the screen, and so does the view.
  decorators: [() => ({ Component: AppContentShell })],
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

// A drag pans, the wheel zooms about the pointer, and the toolbar fits the
// diagram or goes back to 100%.
export const PansAndZooms: Story = {
  tags: ["no-vrt"],
  args: Default.args,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const svg = canvasElement.querySelector<SVGSVGElement>(
      "svg.diagram-surface",
    );
    if (!svg) throw new Error("no canvas");
    const zoom = canvas.getByLabelText("Zoom");
    const box = () => {
      const [x = 0, y = 0, width = 0] = (svg.getAttribute("viewBox") ?? "")
        .split(" ")
        .map(Number);
      return { x, y, width };
    };
    await waitFor(() => expect(box().width).toBeGreaterThan(0));
    const fitted = zoom.textContent;
    const { x, y, width } = box();

    const at = { clientX: 300, clientY: 300, button: 0, bubbles: true };
    svg.dispatchEvent(new PointerEvent("pointerdown", at));
    svg.dispatchEvent(
      new PointerEvent("pointermove", { ...at, clientX: 350, clientY: 320 }),
    );
    svg.dispatchEvent(new PointerEvent("pointerup", at));
    const zoomNow = svg.clientWidth / width;
    await waitFor(() => expect(box().x).toBeCloseTo(x - 50 / zoomNow));
    await expect(box().y).toBeCloseTo(y - 20 / zoomNow);

    svg.dispatchEvent(
      new WheelEvent("wheel", { ...at, deltaY: -100, cancelable: true }),
    );
    await waitFor(() => expect(box().width).toBeCloseTo(width / 1.1));
    await expect(zoom.textContent).not.toBe(fitted);

    await userEvent.click(canvas.getByRole("button", { name: /Reset/ }));
    await expect(zoom).toHaveTextContent("100%");
    await waitFor(() => expect([box().x, box().y]).toEqual([0, 0]));
    await userEvent.click(canvas.getByRole("button", { name: /Fit/ }));
    await waitFor(() => expect(zoom.textContent).toBe(fitted));
  },
};

// A link in a note of a read-only diagram opens in a new tab on a plain
// click: the page leaves it to the browser.
export const NoteLinkOpensInANewTab: Story = {
  tags: ["no-vrt"],
  args: {
    scene: buildReadOnlyScene(
      sceneOf({
        ...sample,
        notes: [
          {
            text: "Tracked in [issue #42](https://example.com/issues/42)",
            x: 40,
            y: 260,
          },
        ],
      }),
    ),
    projectId: "local/demo-project",
    diagramPath: "overview.hcl",
  },
  play: async ({ canvasElement }) => {
    const link = await within(canvasElement).findByTestId("annotation-link");
    await expect(link).toHaveAttribute("href", "https://example.com/issues/42");
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", "external noopener noreferrer");
    // No Ctrl or Cmd needed, as in Modeling.
    await expect(link.querySelector("title")).toBeNull();
  },
};
