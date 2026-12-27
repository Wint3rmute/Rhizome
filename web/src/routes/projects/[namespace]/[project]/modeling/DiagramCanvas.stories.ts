import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, waitFor } from "storybook/test";
import { sceneOf } from "../../../../../testing/sceneOf";
import DiagramCanvasHost from "./DiagramCanvasHost.svelte";
import {
  computeDirectionalHandles,
  computePortPositions,
  computeResizeHandles,
  computeVisibleConnections,
  elbowPath,
  nodeFontSizePx,
  nodeLabelLayout,
} from "./geometry";
import { buildReadOnlyScene, type DiagramScene } from "./scene";

// Contract for the shared canvas: editor chrome (handles, marquee, rubber-band,
// selected edge) and the read-only link DOM. Asserted in the play function
// rather than a screenshot — the rubber-band pulses, and the interesting
// question is whether the path `d` is the same elbow the geometry module emits.
const meta = {
  title: "Diagrams/DiagramCanvas",
  component: DiagramCanvasHost,
  tags: ["no-vrt"],
} satisfies Meta<typeof DiagramCanvasHost>;

export default meta;

type Story = StoryObj<typeof meta>;

const editorScene: DiagramScene = {
  nodes: [
    {
      id: "sys/a",
      index: 0,
      label: "Ingest",
      box: { x: 0, y: 0, width: 100, height: 60, textAlign: "center" },
      selected: false,
      dimmed: false,
      reparentTarget: false,
      ports: [{ label: "out", role: "provider", visible: false }],
      handles: "both",
    },
    {
      id: "sys/b",
      index: 1,
      label: "Worker",
      box: { x: 200, y: 0, width: 100, height: 60, textAlign: "center" },
      selected: true,
      dimmed: false,
      reparentTarget: true,
      ports: [],
      handles: "resize",
    },
  ],
  edges: [
    {
      id: "wire:0:1",
      label: "wire",
      from: 0,
      to: 1,
      fromPort: "out",
      arrow: "forward",
      selected: true,
    },
  ],
  notes: [
    {
      id: "note-0",
      index: 0,
      text: "hello",
      x: 10,
      y: 90,
      scale: 1,
      selected: true,
    },
  ],
  overlays: [
    { type: "marquee", box: { x: 5, y: 5, width: 40, height: 20 } },
    {
      type: "rubber-band",
      from: { x: 0, y: 0 },
      to: { x: 50, y: 10 },
      orientation: "horizontal",
    },
  ],
};

export const EditorChrome: Story = {
  args: { scene: editorScene, onPortPointerDown: () => {} },
  play: async ({ canvasElement }) => {
    const visible = computeVisibleConnections(
      editorScene.edges,
      (index) => editorScene.nodes.find((node) => node.index === index)?.box,
    );
    const edge = visible[0];
    if (!edge) throw new Error("expected a visible edge");
    // The arrowhead is a polygon in the edge group, not an SVG marker, so it
    // fades with the line. The selected edge is the primary stroke.
    const selectedEdge = canvasElement.querySelector(
      "[data-testid='diagram-edge']",
    );
    const selectedPath = selectedEdge?.querySelector(".diagram-edge-line");
    if (!selectedPath) throw new Error("expected the edge's line");
    await expect(getComputedStyle(selectedPath).strokeWidth).toBe("1.5px");
    await expect(selectedPath.getAttribute("d")).toBe(
      elbowPath(edge.a.x, edge.a.y, edge.b.x, edge.b.y, edge.orientation),
    );
    await expect(
      selectedEdge?.querySelector("polygon")?.getAttribute("fill"),
    ).toBe("var(--accent)");

    const rubber = canvasElement.querySelector(
      "[data-testid='diagram-rubber-band']",
    );
    await expect(rubber?.getAttribute("d")).toBe(
      elbowPath(0, 0, 50, 10, "horizontal"),
    );
    await expect(rubber?.getAttribute("marker-end")).toBe("url(#arrow)");

    const marquee = canvasElement.querySelector(
      "[data-testid='diagram-marquee']",
    );
    await expect(marquee?.getAttribute("width")).toBe("40");

    const ports = canvasElement.querySelectorAll(
      "[data-testid='diagram-port']",
    );
    await expect(ports.length).toBe(1);
    const expectedPort = computePortPositions(100, 60, [
      {
        label: "out",
        role: "provider",
      },
    ])[0];
    if (!expectedPort) throw new Error("expected a port position");
    await expect(ports[0]?.getAttribute("transform")).toBe(
      `translate(${String(expectedPort.x)}, ${String(expectedPort.y)})`,
    );
    await expect(ports[0]?.querySelector("title")?.textContent).toBe(
      "out (provider, untyped) — drag to move, Alt+drag to connect",
    );

    const side = computeDirectionalHandles(100, 60)[0];
    if (!side) throw new Error("expected a side handle");
    const sideHandles = canvasElement.querySelectorAll(
      "[data-testid='diagram-side-handle']",
    );
    await expect(sideHandles.length).toBe(4);
    await expect(sideHandles[0]?.getAttribute("transform")).toBe(
      `translate(${String(side.x)}, ${String(side.y)})`,
    );

    const resize = computeResizeHandles(100, 60, 10, 6)[0];
    if (!resize) throw new Error("expected a resize handle");
    const resizeHandles = canvasElement.querySelectorAll(
      "[data-testid='diagram-resize-handle']",
    );
    await expect(resizeHandles.length).toBe(16);
    await expect(resizeHandles[0]?.getAttribute("x")).toBe(String(resize.x));

    await expect(
      canvasElement.querySelectorAll("[data-testid='diagram-reparent-target']")
        .length,
    ).toBe(1);
    await expect(
      canvasElement.querySelector("[data-testid='diagram-note-frame']"),
    ).toBeTruthy();
    await expect(canvasElement.textContent).toContain("hello");
  },
};

// Routing cases: a right-edge port into a top-edge port takes one knee;
// same-axis ports keep the double knee. Both pin the path to the dots and
// point the arrowhead along the arrival axis.
const kneeScene = (toSpot: {
  side: "top" | "left";
  offset: number;
}): DiagramScene => ({
  nodes: [
    {
      id: "sys/a",
      index: 0,
      label: "A",
      box: { x: 0, y: 0, width: 100, height: 60, textAlign: "center" },
      selected: false,
      dimmed: false,
      reparentTarget: false,
      ports: [
        {
          label: "out",
          role: "provider",
          visible: false,
          spot: { side: "right", offset: 0.5 },
        },
      ],
      handles: "none",
    },
    {
      id: "sys/b",
      index: 1,
      label: "B",
      box: { x: 200, y: 200, width: 100, height: 60, textAlign: "center" },
      selected: false,
      dimmed: false,
      reparentTarget: false,
      ports: [{ label: "in", role: "consumer", visible: false, spot: toSpot }],
      handles: "none",
    },
  ],
  edges: [
    {
      id: "wire:0:1",
      label: "wire",
      from: 0,
      to: 1,
      fromPort: "out",
      toPort: "in",
      arrow: "forward",
      selected: false,
    },
  ],
  notes: [],
  overlays: [],
});

export const SingleKnee: Story = {
  args: { scene: kneeScene({ side: "top", offset: 0.5 }) },
  play: async ({ canvasElement }) => {
    // Dots at (100, 30) and (250, 200): leave horizontal, arrive vertical.
    // Corner (250, 30) clears both boxes, so one knee suffices.
    const edge = canvasElement.querySelector("[data-testid='diagram-edge']");
    const path = edge?.querySelector("path:not([stroke='transparent'])");
    await expect(path?.getAttribute("d")).toBe(
      elbowPath(100, 30, 250, 200, "horizontal", 10, "vertical"),
    );
    // Arrowhead arrives pointing down into the top-edge dot.
    await expect(edge?.querySelector("polygon")?.getAttribute("points")).toBe(
      "250,200 247,192 253,192",
    );
  },
};

export const DoubleKnee: Story = {
  args: { scene: kneeScene({ side: "left", offset: 0.75 }) },
  play: async ({ canvasElement }) => {
    // Dots at (100, 30) and (200, 245): same axis, offset — H-V-H jog.
    const edge = canvasElement.querySelector("[data-testid='diagram-edge']");
    const path = edge?.querySelector("path:not([stroke='transparent'])");
    await expect(path?.getAttribute("d")).toBe(
      elbowPath(100, 30, 200, 245, "horizontal", 10, "horizontal"),
    );
    // Arrowhead arrives pointing right into the left-edge dot.
    await expect(edge?.querySelector("polygon")?.getAttribute("points")).toBe(
      "200,245 192,248 192,242",
    );
  },
};

const readOnlyScene = buildReadOnlyScene(
  sceneOf({
    nodes: [
      { label: "goggles", box: { x: 0, y: 0, width: 80, height: 40 } },
      {
        label: "radio",
        parentIndex: 0,
        box: { x: 120, y: 10, width: 80, height: 40 },
      },
    ],
  }),
  (node) => node.label !== "radio",
);

export const ReadOnlyLinks: Story = {
  args: {
    scene: readOnlyScene,
    linkNodes: true,
    onNodeClick: () => {},
  },
  play: async ({ canvasElement }) => {
    const bodies = canvasElement.querySelectorAll("a > g > g");
    await expect(bodies.length).toBe(2);

    const links = canvasElement.querySelectorAll("a");
    await expect(links[0]?.getAttribute("aria-label")).toBe(
      "goggles, no detailed view",
    );
    await expect(links[1]?.getAttribute("aria-label")).toBe(
      "radio, open detailed view",
    );
    await expect(
      links[0]?.querySelector("g")?.classList.contains("opacity-90"),
    ).toBe(true);
    await expect(
      links[1]?.querySelector("g")?.classList.contains("opacity-90"),
    ).toBe(false);
  },
};

// Dots are selection-gated: labels show for drawn edges, dots only when selected.
const dotScene = (opts: {
  selectNode: boolean;
  selectEdge: boolean;
}): DiagramScene => ({
  nodes: [
    {
      id: "sys/a",
      index: 0,
      label: "A",
      box: { x: 0, y: 0, width: 100, height: 60, textAlign: "center" },
      selected: opts.selectNode,
      dimmed: false,
      reparentTarget: false,
      ports: [{ label: "out", role: "provider", visible: false }],
      handles: "none",
    },
    {
      id: "sys/b",
      index: 1,
      label: "B",
      box: { x: 200, y: 0, width: 100, height: 60, textAlign: "center" },
      selected: false,
      dimmed: false,
      reparentTarget: false,
      ports: [{ label: "in", role: "consumer", visible: false }],
      handles: "none",
    },
  ],
  edges: [
    {
      id: "wire:0:1",
      label: "wire",
      from: 0,
      to: 1,
      fromPort: "out",
      toPort: "in",
      arrow: "forward",
      selected: opts.selectEdge,
    },
  ],
  notes: [],
  overlays: [],
});

export const DotsHiddenWhenNothingSelected: Story = {
  args: {
    scene: dotScene({ selectNode: false, selectEdge: false }),
    onPortPointerDown: () => {},
  },
  play: async ({ canvasElement }) => {
    const ports = canvasElement.querySelectorAll("[data-testid=diagram-port]");
    await expect(ports.length).toBe(2);
    await expect(canvasElement.textContent).toContain("out");
    await expect(canvasElement.textContent).toContain("in");
    await expect(
      canvasElement.querySelectorAll("[data-testid=diagram-port-pin]").length,
    ).toBe(0);
  },
};

export const DotsShownWhenNodeSelected: Story = {
  args: {
    scene: dotScene({ selectNode: true, selectEdge: false }),
    onPortPointerDown: () => {},
  },
  play: async ({ canvasElement }) => {
    const ports = canvasElement.querySelectorAll("[data-testid=diagram-port]");
    await expect(ports.length).toBe(2);
    await expect(
      canvasElement.querySelectorAll("[data-testid=diagram-port-pin]").length,
    ).toBe(1);
  },
};

export const DotsShownWhenEdgeSelected: Story = {
  args: {
    scene: dotScene({ selectNode: false, selectEdge: true }),
    onPortPointerDown: () => {},
  },
  play: async ({ canvasElement }) => {
    const ports = canvasElement.querySelectorAll("[data-testid=diagram-port]");
    await expect(ports.length).toBe(2);
    await expect(
      canvasElement.querySelectorAll("[data-testid=diagram-port-pin]").length,
    ).toBe(2);
  },
};

// Connection labels render as square hairline tags on `surface`, like port
// labels (CanvasNode README).
export const ConnectionLabelPill: Story = {
  args: { scene: dotScene({ selectNode: false, selectEdge: false }) },
  play: async ({ canvasElement }) => {
    const edge = canvasElement.querySelector("[data-testid=diagram-edge]");
    const rect = edge?.querySelector("rect");
    await expect(rect?.getAttribute("fill")).toBe("var(--surface)");
    await expect(rect?.getAttribute("stroke")).toBe("var(--line-strong)");
    const text = edge?.querySelector("text");
    await expect(text?.textContent).toBe("wire");
    await expect(text?.getAttribute("fill")).toBe("var(--ink)");
  },
};

export const ConnectionLabelSelectedPill: Story = {
  args: { scene: dotScene({ selectNode: false, selectEdge: true }) },
  play: async ({ canvasElement }) => {
    const edge = canvasElement.querySelector("[data-testid=diagram-edge]");
    const rect = edge?.querySelector("rect");
    await expect(rect?.getAttribute("fill")).toBe("var(--surface)");
    await expect(rect?.getAttribute("stroke")).toBe("var(--accent)");
    const text = edge?.querySelector("text");
    await expect(text?.textContent).toBe("wire");
    await expect(text?.getAttribute("fill")).toBe("var(--ink)");
  },
};

// Ports ride their naming edges' tween opacity: a leaving port fades out
// with its edge, an arriving one fades in, a staying one stays solid —
// instead of sitting at full opacity and blinking at a transition boundary.
const portFadeScene: DiagramScene = {
  nodes: [
    {
      id: "sys/a",
      index: 0,
      label: "A",
      box: { x: 0, y: 0, width: 100, height: 60, textAlign: "center" },
      selected: false,
      dimmed: false,
      reparentTarget: false,
      ports: [
        { label: "leaving", role: "provider", visible: false },
        { label: "staying", role: "provider", visible: false },
      ],
      handles: "none",
    },
    {
      id: "sys/b",
      index: 1,
      label: "B",
      box: { x: 200, y: 0, width: 100, height: 60, textAlign: "center" },
      selected: false,
      dimmed: false,
      reparentTarget: false,
      ports: [{ label: "arriving", role: "consumer", visible: false }],
      handles: "none",
    },
  ],
  edges: [
    {
      id: "old:0:1",
      label: "old",
      from: 0,
      to: 1,
      fromPort: "leaving",
      arrow: "forward",
      selected: false,
      opacity: 0.25,
    },
    {
      id: "kept:0:1",
      label: "kept",
      from: 0,
      to: 1,
      fromPort: "staying",
      arrow: "forward",
      selected: false,
    },
    {
      id: "new:0:1",
      label: "new",
      from: 0,
      to: 1,
      toPort: "arriving",
      arrow: "forward",
      selected: false,
      opacity: 0.75,
    },
  ],
  notes: [],
  overlays: [],
};

export const PortFadeRidesEdgeTween: Story = {
  args: { scene: portFadeScene },
  play: async ({ canvasElement }) => {
    const byLabel = new Map(
      Array.from(
        canvasElement.querySelectorAll("[data-testid=diagram-port]"),
      ).map((port) => [port.textContent, port.getAttribute("opacity")]),
    );
    await expect(byLabel.get("leaving")).toBe("0.25");
    // Resting edges carry no fade: the attribute stays omitted, as before.
    await expect(byLabel.get("staying")).toBeNull();
    await expect(byLabel.get("arriving")).toBe("0.75");
  },
};

// A node whose text alignment changes between views slides its label from
// the old placement to the new one instead of jumping at the start of the
// tween. Frozen halfway from "center" to "top-left" on a 200×100 box.
const labelSlideScene: DiagramScene = {
  nodes: [
    {
      id: "sys/fc",
      index: 0,
      label: "Flight controller",
      box: { x: 0, y: 0, width: 200, height: 100, textAlign: "top-left" },
      selected: false,
      dimmed: false,
      reparentTarget: false,
      ports: [],
      handles: "none",
      labelTween: { from: "center", t: 0.5 },
    },
  ],
  edges: [],
  notes: [],
  overlays: [],
};

export const LabelSlidesBetweenAlignments: Story = {
  args: { scene: labelSlideScene },
  play: async ({ canvasElement }) => {
    const text = canvasElement.querySelector<SVGTextElement>(
      "[data-testid=diagram-node] text",
    );
    if (!text) throw new Error("node label not rendered");
    // Drawn in the target's anchor/baseline the whole way, so it stays put
    // when the resting scene takes over at t = 1...
    await expect(text.getAttribute("text-anchor")).toBe("start");
    await expect(text.getAttribute("dominant-baseline")).toBe("hanging");
    await expect(text.getAttribute("x")).toBe("8");
    await expect(text.getAttribute("y")).toBe("8");
    // ...and translated down/right, halfway back towards the centre.
    const slide = text.transform.baseVal.consolidate()?.matrix;
    await expect(slide?.e ?? 0).toBeGreaterThan(0);
    await expect(slide?.f ?? 0).toBeGreaterThan(0);
  },
};

// The first frame of a label slide must draw the label exactly where the
// previous view rested it: no jump. Left: a node at t = 0 of a slide from
// "center" (with its icon) to "top-center". Right: the same node resting at
// "center". The labels must sit at the same spot inside their boxes.
const restingFrom = (x: number) => ({
  id: `sys/${String(x)}`,
  index: x,
  label: "flight-controller",
  icon: "computer",
  selected: false,
  dimmed: false,
  reparentTarget: false,
  ports: [],
  handles: "none" as const,
});
const firstFrameScene: DiagramScene = {
  nodes: [
    {
      ...restingFrom(0),
      box: { x: 0, y: 0, width: 200, height: 100, textAlign: "top-center" },
      labelTween: { from: "center", t: 0 },
    },
    {
      ...restingFrom(1),
      box: { x: 300, y: 0, width: 200, height: 100, textAlign: "center" },
    },
  ],
  edges: [],
  notes: [],
  overlays: [],
};

export const LabelDoesNotJumpOnFirstFrame: Story = {
  args: { scene: firstFrameScene },
  play: async ({ canvasElement }) => {
    const nodes = Array.from(
      canvasElement.querySelectorAll("[data-testid=diagram-node]"),
    );
    const placement = (node: Element | undefined) => {
      const box = node
        ?.querySelector("[data-testid=diagram-node-box]")
        ?.getBoundingClientRect();
      const label = node?.querySelector("text")?.getBoundingClientRect();
      if (!box || !label) throw new Error("node not rendered");
      return { x: label.left - box.left, y: label.top - box.top };
    };
    await document.fonts.ready;
    await waitFor(async () => {
      const sliding = placement(nodes[0]);
      const rested = placement(nodes[1]);
      await expect(Math.abs(sliding.x - rested.x)).toBeLessThan(0.05);
      await expect(Math.abs(sliding.y - rested.y)).toBeLessThan(0.05);
    });
  },
};

// A node whose font size changes between views grows its label and icon
// instead of snapping. Frozen halfway from "small" to "xl".
const labelGrowScene: DiagramScene = {
  nodes: [
    {
      id: "sys/fc",
      index: 0,
      label: "Flight controller",
      icon: "microchip",
      box: {
        x: 0,
        y: 0,
        width: 360,
        height: 140,
        textAlign: "center",
        fontSize: "xl",
      },
      selected: false,
      dimmed: false,
      reparentTarget: false,
      ports: [],
      handles: "none",
      labelTween: { from: "center", fromFontSize: "small", t: 0.5 },
    },
  ],
  edges: [],
  notes: [],
  overlays: [],
};

export const LabelGrowsBetweenFontSizes: Story = {
  args: { scene: labelGrowScene },
  play: async ({ canvasElement }) => {
    const text = canvasElement.querySelector<SVGTextElement>(
      "[data-testid=diagram-node] text",
    );
    if (!text) throw new Error("node label not rendered");
    await expect(Number(text.getAttribute("font-size"))).toBeCloseTo(
      (nodeFontSizePx("small") + nodeFontSizePx("xl")) / 2,
      5,
    );
    // The icon is halfway between its small and xl sizes too.
    const glyph = canvasElement.querySelector("[data-testid=diagram-node] svg");
    const small = nodeLabelLayout("center", "", 360, 140, true, 0, "small");
    const xl = nodeLabelLayout("center", "", 360, 140, true, 0, "xl");
    await expect(Number(glyph?.getAttribute("width"))).toBeCloseTo(
      ((small.icon?.size ?? 0) + (xl.icon?.size ?? 0)) / 2,
      5,
    );
  },
};
