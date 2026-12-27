import type { Meta, StoryObj } from "@storybook/svelte";
import type { ScenePort } from "rhizome";
import { expect, waitFor, within } from "storybook/test";
import {
  type NodeDraft,
  type SceneDraft,
  sceneOf,
} from "../../../../../testing/sceneOf";
import DiagramStaticView from "./DiagramStaticView.svelte";
import {
  elbowPath,
  labelHangingY,
  nodeFontSizePx,
  nodeLabelLayout,
} from "./geometry";
import { buildReadOnlyScene, type DiagramScene } from "./scene";

// Renders "fullscreen" so the auto-fit viewBox has real room to work
// with, matching how the real canvas fills its own flex-1 column.
const meta = {
  title: "Diagrams/DiagramStaticView",
  component: DiagramStaticView,
  parameters: {
    layout: "fullscreen",
  },
} satisfies Meta<typeof DiagramStaticView>;

export default meta;

type Story = StoryObj<typeof meta>;

function drawn(draft: SceneDraft, selected: number[] = []): DiagramScene {
  const scene = buildReadOnlyScene(sceneOf(draft));
  for (const node of scene.nodes) node.selected = selected.includes(node.index);
  return scene;
}

// A small, flat pipeline: three top-level components, two connections.
const pipeline: SceneDraft = {
  nodes: [
    { label: "Ingest API", box: { x: 0, y: 40, width: 140, height: 80 } },
    { label: "Message Queue", box: { x: 220, y: 40, width: 140, height: 80 } },
    { label: "Worker", box: { x: 440, y: 40, width: 140, height: 80 } },
  ],
  edges: [
    { from: 0, to: 1, label: "publish" },
    { from: 1, to: 2, label: "consume" },
  ],
};

export const Pipeline: Story = {
  args: { scene: drawn(pipeline) },
};

// Same pipeline as `Pipeline`, but with a single node selected — exercising
// the selection outline drawn on top of the node's own border.
export const SingleSelected: Story = {
  args: { scene: drawn(pipeline, [1]) },
};

// A nested composite: "Drone" contains "Flight Controller" and "Motor",
// which are drawn on top of (rendered after) their parent.
export const NestedComponents: Story = {
  args: {
    scene: drawn({
      nodes: [
        {
          label: "Drone",
          box: { x: 0, y: 0, width: 320, height: 220, textAlign: "top-left" },
        },
        {
          label: "Ground Station",
          box: { x: 420, y: 90, width: 140, height: 80 },
        },
        {
          label: "Flight Controller",
          parentIndex: 0,
          box: { x: 30, y: 50, width: 120, height: 70 },
        },
        {
          label: "Motor",
          parentIndex: 0,
          box: { x: 180, y: 50, width: 100, height: 70 },
        },
      ],
      edges: [
        { from: 2, to: 3, label: "PWM" },
        { from: 1, to: 2, label: "telemetry" },
      ],
    }),
  },
};

// No component is placed on the canvas yet — the viewBox falls back to a
// fixed default instead of collapsing/erroring on an empty bounding box.
export const Empty: Story = {
  tags: ["no-vrt"],
  args: { scene: drawn({}) },
};

// The pipeline with free-standing view annotations rendered at absolute
// canvas positions — including a multi-line annotation (newline in text)
// and a Markdown-styled one (**bold** and `code` runs). Each Markdown line
// is its own outer <tspan>; styled runs nest one level deeper, so the two
// lines share a grandparent <text>.
export const WithAnnotations: Story = {
  args: {
    scene: drawn({
      ...pipeline,
      notes: [
        { text: "Ingest path", x: 10, y: 10 },
        { text: "Processed here\n(2 workers)", x: 230, y: 140 },
        { text: "**Note** on `queue`", x: 200, y: 190 },
      ],
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // The multi-line annotation renders one outer <tspan> per line, with
    // the text in a nested run tspan.
    const firstLine = await canvas.findByText("Processed here");
    const secondLine = await canvas.findByText("(2 workers)");
    await expect(firstLine.tagName.toLowerCase()).toBe("tspan");
    await expect(secondLine.tagName.toLowerCase()).toBe("tspan");
    await expect(firstLine.parentElement?.parentElement).toBe(
      secondLine.parentElement?.parentElement,
    );
    // The Markdown annotation renders a bold run, never raw `**` source.
    const bold = await canvas.findByText("Note");
    await expect(bold.getAttribute("font-weight")).toBe("bold");
    await expect(canvas.queryByText("**Note**")).toBeNull();
    // Its `code` run gets a tinted background <rect>, filled from the same
    // `--inline-code-bg` the HTML renderer's `.inline-code` uses (app.css).
    // The marker paints before (under) the text.
    const code = await canvas.findByText("queue");
    await expect(code.tagName.toLowerCase()).toBe("tspan");
    const markers = canvasElement.querySelectorAll(
      'rect[fill="var(--inline-code-bg)"]',
    );
    await expect(markers.length).toBe(1);
    await expect(markers[0]?.nextElementSibling).toBe(code.closest("text"));
    // The marker hugs `queue` alone, never the whole note (WebKit's getBBox
    // on a <tspan> reports the enclosing <text>, which once tinted it all).
    const marker = markers[0] as SVGRectElement;
    const note = code.closest("text");
    if (note === null) throw new Error("code run is outside a <text>");
    await expect(marker.getBBox().width).toBeLessThan(note.getBBox().width / 2);
  },
};

// The pipeline with an annotation placed far outside the node cluster's
// bounding box and a scaled one — the auto-fit viewBox must extend to
// include them, else the note would be clipped out of the Explore viewport.
export const AnnotationsExtendTheFittedViewport: Story = {
  args: {
    scene: drawn({
      ...pipeline,
      notes: [
        { text: "Distant note", x: 1200, y: -300, scale: 1.5 },
        { text: "Below the cluster", x: 100, y: 900 },
      ],
    }),
  },
};

// Only annotations, no placed components — the viewBox must still fit them
// (previously fell back to the fixed "0 0 100 100" default).
export const AnnotationsOnly: Story = {
  args: { scene: drawn({ notes: [{ text: "Just a note", x: 0, y: 0 }] }) },
};

// ---------------------------------------------------------------------------
// DiagramNodeBody — the box + selection outline + icon/label block shared by
// this renderer and the interactive canvas. Exercised through DiagramStaticView
// (its root is a bare <g>, so it only renders inside a host <svg>), with the
// rendered geometry asserted against geometry.nodeLabelLayout so the two
// renderers can never drift apart again.
// ---------------------------------------------------------------------------

const iconNodes: NodeDraft[] = [
  {
    label: "top-left",
    icon: "microchip",
    box: { x: 0, y: 0, width: 200, height: 120, textAlign: "top-left" },
  },
  {
    label: "top-center",
    icon: "server",
    box: { x: 240, y: 0, width: 200, height: 120, textAlign: "top-center" },
  },
  {
    label: "center",
    icon: "wifi",
    box: { x: 480, y: 0, width: 200, height: 120, textAlign: "center" },
  },
  {
    label: "plain top-left",
    box: { x: 0, y: 160, width: 200, height: 120, textAlign: "top-left" },
  },
  {
    label: "plain top-center",
    box: { x: 240, y: 160, width: 200, height: 120, textAlign: "top-center" },
  },
  {
    label: "plain center",
    box: { x: 480, y: 160, width: 200, height: 120, textAlign: "center" },
  },
];

// The three icon-bearing nodes, in render order, with the placement
// nodeLabelLayout says they must get. Spelled out (rather than recomputed
// from the boxes above) so a change to the layout function shows up here as
// a deliberate edit, not a silently-updated expectation.
const expectedIconNodes = [
  { align: "top-left", label: "top-left", width: 200, height: 120 },
  { align: "top-center", label: "top-center", width: 200, height: 120 },
  { align: "center", label: "center", width: 200, height: 120 },
] as const;

export const IconsAndTextAlignments: Story = {
  args: { scene: drawn({ nodes: iconNodes }) },
  play: async ({ canvasElement }) => {
    // DiagramStaticView -> DiagramCanvas -> DiagramNodeBody,
    // whose root is the <g> holding the body rect, the icon glyph and the label.
    const bodies = canvasElement.querySelectorAll("a > g > g");
    await expect(bodies.length).toBe(6);

    // Only the three icon-bearing nodes render a nested <svg> glyph.
    const glyphs = canvasElement.querySelectorAll("a > g > g > svg");
    await expect(glyphs.length).toBe(3);

    // Labels are measured in a web font; once it has loaded the nodes
    // re-measure (FontLoadState), so compare against the settled layout.
    await document.fonts.ready;
    await waitFor(async () => {
      for (const [i, node] of expectedIconNodes.entries()) {
        const glyph = glyphs[i];
        const text = bodies[i]?.querySelector("text");
        // The renderer measures the label from the DOM, so the expectation must
        // use the same measured width to match.
        const measured = text?.getComputedTextLength() ?? 0;
        const expected = nodeLabelLayout(
          node.align,
          node.label,
          node.width,
          node.height,
          true,
          measured,
        );
        await expect(glyph?.getAttribute("x")).toBe(String(expected.icon?.x));
        await expect(glyph?.getAttribute("y")).toBe(String(expected.icon?.y));
        await expect(glyph?.getAttribute("width")).toBe(
          String(expected.icon?.size),
        );
        await expect(text?.getAttribute("x")).toBe(String(expected.text.x));
        // Labels are drawn in the "hanging" baseline (labelHangingY).
        await expect(text?.getAttribute("y")).toBe(
          String(labelHangingY(expected.text, 13)),
        );
        await expect(text?.getAttribute("text-anchor")).toBe(
          expected.text.anchor,
        );
        await expect(text?.getAttribute("dominant-baseline")).toBe("hanging");

        // top-center: the icon+label row, measured as rendered, must be centered
        // on the box (this is the regression the measurement fixes).
        if (node.align === "top-center") {
          const iconX = Number(glyph?.getAttribute("x"));
          const rowLeft = iconX;
          const rowRight = Number(text?.getAttribute("x")) + measured;
          await expect(
            Math.abs((rowLeft + rowRight) / 2 - node.width / 2),
          ).toBeLessThan(0.5);
        }
      }
    });

    // Icon-less nodes fall back to the plain textPosition placement.
    const plain = nodeLabelLayout("center", "plain center", 200, 120, false);
    const plainText = bodies[5]?.querySelector("text");
    await expect(plainText?.getAttribute("x")).toBe(String(plain.text.x));
    await expect(plainText?.getAttribute("y")).toBe(
      String(labelHangingY(plain.text, 13)),
    );
  },
};

// The per-view `font_size` reaches the shared node body: the four sizes side
// by side, each label drawn at its own size and centred in an equal box.
// Every font size (rows) in every label placement (columns), with an icon,
// plus an icon-less centred node, so a change to NODE_FONT_SCALE or
// NODE_ICON_SCALE shows up as one deliberate VRT diff.
const fontSizeRows = ["small", "medium", "large", "xl"] as const;
const fontSizeColumns = [
  { align: "top-left", icon: "microchip" },
  { align: "top-center", icon: "server" },
  { align: "center", icon: "wifi" },
  { align: "center", icon: undefined },
] as const;
const FONT_GRID_WIDTH = 220;
const FONT_GRID_HEIGHT = 140;
const fontGrid = fontSizeRows.flatMap((size, row) =>
  fontSizeColumns.map((column, col) => ({
    label: size,
    ...(column.icon === undefined ? {} : { icon: column.icon }),
    box: {
      x: col * (FONT_GRID_WIDTH + 40),
      y: row * (FONT_GRID_HEIGHT + 40),
      width: FONT_GRID_WIDTH,
      height: FONT_GRID_HEIGHT,
      textAlign: column.align,
      fontSize: size,
    },
  })),
);

export const NodeFontSizes: Story = {
  args: { scene: drawn({ nodes: fontGrid }) },
  play: async ({ canvasElement }) => {
    const bodies = Array.from(canvasElement.querySelectorAll("a > g > g"));
    await expect(bodies.length).toBe(fontGrid.length);
    for (const [i, cell] of fontGrid.entries()) {
      const text = bodies[i]?.querySelector("text");
      await expect(Number(text?.getAttribute("font-size"))).toBe(
        nodeFontSizePx(cell.box.fontSize),
      );
      // The icon grows with its label (NODE_ICON_SCALE).
      const glyph = bodies[i]?.querySelector("svg");
      if (cell.icon === undefined) {
        await expect(glyph).toBeNull();
        continue;
      }
      const expected = nodeLabelLayout(
        cell.box.textAlign,
        cell.label,
        cell.box.width,
        cell.box.height,
        true,
        undefined,
        cell.box.fontSize,
      );
      await expect(glyph?.getAttribute("width")).toBe(
        String(expected.icon?.size),
      );
    }
  },
};

// The model-level visual attributes (color / border / font) reach the shared
// node body: a dashed red outline and a bold italic label.
export const NodeVisualStyles: Story = {
  args: {
    scene: drawn(
      {
        nodes: [
          {
            label: "styled",
            color: "red",
            border: "dashed",
            font: "bold",
            box: { x: 0, y: 0, width: 160, height: 90 },
          },
          {
            label: "dotted",
            color: "violet",
            border: "dotted",
            font: "italic",
            box: { x: 200, y: 0, width: 160, height: 90 },
          },
          { label: "plain", box: { x: 400, y: 0, width: 160, height: 90 } },
        ],
      },
      [1],
    ),
  },
  play: async ({ canvasElement }) => {
    const bodies = Array.from(canvasElement.querySelectorAll("a > g > g"));
    await expect(bodies.length).toBe(3);

    // Each body's first rect is the node box itself (the selection frames,
    // when present, follow it).
    const nodeRects = bodies.map((body) => body.querySelector("rect"));
    const [styled, dotted, plain] = nodeRects;
    // A model color is the 1px outline, drawn from its palette token.
    await expect(styled?.getAttribute("stroke")).toBe("var(--red)");
    await expect(styled?.getAttribute("stroke-dasharray")).toBe("6 4");
    // Selection never recolours the part: the selected node keeps its model
    // colour and border pattern; the nested frames mark the selection.
    await expect(dotted?.getAttribute("stroke")).toBe("var(--violet)");
    await expect(dotted?.getAttribute("stroke-dasharray")).toBe("1.5 3");
    // An uncolored node has a solid line-strong outline.
    await expect(plain?.getAttribute("stroke")).toBe("var(--line-strong)");
    await expect(plain?.getAttribute("stroke-dasharray")).toBeNull();

    // The selected node gains two nested frames: line-strong, then accent-tint.
    const frames = bodies[1]?.querySelectorAll(
      '[data-testid="diagram-selection-frame"]',
    );
    await expect(
      Array.from(frames ?? []).map((f) => f.getAttribute("stroke")),
    ).toEqual(["var(--line-strong)", "var(--accent-tint)"]);
  },
};

/** A sensor with these ports, read by a controller. */
function sensorBus(
  ports: NonNullable<NodeDraft["ports"]>,
  spot?: ScenePort["spot"],
): SceneDraft {
  const input = { label: "i2c-in", role: "consumer" as const };
  return {
    nodes: [
      { label: "sensor", ports, box: { x: 0, y: 40, width: 140, height: 80 } },
      {
        label: "controller",
        ports: [spot ? { ...input, spot } : input],
        box: { x: 220, y: 40, width: 140, height: 80 },
      },
    ],
    edges: [
      {
        from: 0,
        to: 1,
        label: "read-sensor",
        fromPort: "i2c",
        toPort: "i2c-in",
      },
    ],
  };
}

const withIdlePort: NonNullable<NodeDraft["ports"]> = [
  { label: "i2c", role: "provider" },
  { label: "idle", role: "peer" },
];

// Port unification: read-only diagrams show the same labels, outline spots,
// and anchored edges as the editor — but never dots (no interactivity).
// Selection never reveals extra ports; the dot layer needs port handlers
// the static renderer never passes.
export const WithPorts: Story = {
  tags: ["no-vrt"],
  args: {
    scene: drawn(
      sensorBus([{ label: "i2c", role: "provider" }], {
        side: "left",
        offset: 0.25,
      }),
      [0],
    ),
  },
  play: async ({ canvasElement }) => {
    const ports = canvasElement.querySelectorAll(
      "[data-testid='diagram-port']",
    );
    await expect(ports.length).toBe(2);
    const labels = Array.from(ports).map(
      (port) => port.querySelector("text")?.textContent,
    );
    await expect(labels).toEqual(["i2c", "i2c-in"]);
    // Labels only: no dots (and no hit areas) without port handlers.
    await expect(
      canvasElement.querySelectorAll("[data-testid='diagram-port-pin']").length,
    ).toBe(0);
    // The edge anchors to the dragged spot, not the box midpoint.
    const edge = canvasElement.querySelector("[data-testid='diagram-edge']");
    await expect(edge?.querySelector("text")?.textContent).toBe("read-sensor");
  },
};

// Unused-port hiding: labels render only for ports a drawn edge names.
// The sensor's `idle` port has no edge, so only `i2c` and `i2c-in` appear —
// the same rule the editor canvas applies, which keeps views like homelab's
// `main` (lan/wifi unused there) free of clutter.
// No VRT: the play assertions pin the rule; screenshots add nothing.
export const HidesPortsUnusedByDrawnEdges: Story = {
  tags: ["no-vrt"],
  args: { scene: drawn(sensorBus(withIdlePort)) },
  play: async ({ canvasElement }) => {
    const ports = canvasElement.querySelectorAll(
      "[data-testid='diagram-port']",
    );
    await expect(ports.length).toBe(2);
    const labels = Array.from(ports).map(
      (port) => port.querySelector("text")?.textContent,
    );
    await expect(labels).toEqual(["i2c", "i2c-in"]);
  },
};

// Selection never reveals unused ports: the sensor is selected yet its
// `idle` port (no drawn edge) stays hidden — only `i2c` and `i2c-in`
// render. Locks in the unified "shown connection only" rule.
export const HidesUnusedPortsWhenSelected: Story = {
  tags: ["no-vrt"],
  args: { scene: drawn(sensorBus(withIdlePort), [0]) },
  play: async ({ canvasElement }) => {
    const ports = canvasElement.querySelectorAll(
      "[data-testid='diagram-port']",
    );
    await expect(ports.length).toBe(2);
    const labels = Array.from(ports).map(
      (port) => port.querySelector("text")?.textContent,
    );
    await expect(labels).toEqual(["i2c", "i2c-in"]);
  },
};

/** Two boxes, the second 200 to the right and `y` further down, with a
 * connection from the middle of a right edge to `spot`. */
function wire(y: number, spot: NonNullable<ScenePort["spot"]>): SceneDraft {
  const size = { width: 100, height: 60 };
  return {
    nodes: [
      {
        label: "a",
        ports: [
          {
            label: "out",
            role: "provider",
            spot: { side: "right", offset: 0.5 },
          },
        ],
        box: { x: 0, y: 0, ...size },
      },
      {
        label: "b",
        ports: [{ label: "in", role: "consumer", spot }],
        box: { x: 200, y, ...size },
      },
    ],
    edges: [{ from: 0, to: 1, label: "wire", fromPort: "out", toPort: "in" }],
  };
}

// Single-knee routing: a right-edge port into a top-edge port draws one
// corner and arrives vertically. Pixel-covered here (static view); the
// interaction-level assertions live in DiagramCanvas.stories.ts.
export const SingleKnee: Story = {
  args: { scene: drawn(wire(200, { side: "top", offset: 0.5 })) },
  play: async ({ canvasElement }) => {
    const edge = canvasElement.querySelector("[data-testid='diagram-edge']");
    const path = edge?.querySelector("path:not([stroke='transparent'])");
    await expect(path?.getAttribute("d")).toBe(
      elbowPath(100, 30, 250, 200, "horizontal", 10, "vertical"),
    );
    await expect(edge?.querySelector("polygon")?.getAttribute("points")).toBe(
      "250,200 247,192 253,192",
    );
  },
};

// Double-knee routing: same-axis ports keep the H-V-H jog.
export const DoubleKnee: Story = {
  args: { scene: drawn(wire(0, { side: "left", offset: 0.75 })) },
  play: async ({ canvasElement }) => {
    const edge = canvasElement.querySelector("[data-testid='diagram-edge']");
    const path = edge?.querySelector("path:not([stroke='transparent'])");
    await expect(path?.getAttribute("d")).toBe(
      elbowPath(100, 30, 200, 45, "horizontal", 10, "horizontal"),
    );
    await expect(edge?.querySelector("polygon")?.getAttribute("points")).toBe(
      "200,45 192,48 192,42",
    );
  },
};

// Delegation (SPEC/view-rendering.md §6.9): the boundary dot forwards inward with one
// segment per hop, arrowed by flow direction. This story uses a consumer
// inner port so the head points inward (outer → child), which lands in open
// canvas next to the child dot; an outward head would sit under the boundary
// port's own label. Closed box shows only the assembly edge; the open box
// adds the internal segment.
const forecast = {
  from: 0,
  to: 1,
  label: "forecast",
  fromPort: "out",
  toPort: "api",
};
const closedBox: NodeDraft[] = [
  {
    label: "user",
    ports: [{ label: "out", role: "consumer" }],
    box: { x: 0, y: 30, width: 100, height: 60 },
  },
  {
    label: "weather-service",
    ports: [{ label: "api", role: "consumer" }],
    box: { x: 200, y: 0, width: 200, height: 140 },
  },
];

export const DelegationClosedBox: Story = {
  args: { scene: drawn({ nodes: closedBox, edges: [forecast] }) },
};

export const DelegationOpenBox: Story = {
  args: {
    scene: drawn({
      nodes: [
        ...closedBox,
        {
          label: "proxy",
          parentIndex: 1,
          ports: [{ label: "http", role: "consumer" }],
          box: { x: 220, y: 80, width: 110, height: 50 },
        },
      ],
      edges: [
        forecast,
        {
          from: 1,
          to: 2,
          label: "api-delegation",
          fromPort: "api",
          toPort: "http",
        },
      ],
    }),
  },
  play: async ({ canvasElement }) => {
    const edges = canvasElement.querySelectorAll(
      "[data-testid='diagram-edge']",
    );
    await expect(edges.length).toBe(2);
    // Both edges are arrowed: the assembly edge and the delegation segment
    // (inner consumer sinks inward, so its head sits at the child end).
    const polygons = canvasElement.querySelectorAll(
      "[data-testid='diagram-edge'] polygon",
    );
    await expect(polygons.length).toBe(2);
    const labels = Array.from(edges).map(
      (edge) => edge.querySelector("text")?.textContent,
    );
    await expect(labels).toEqual(
      expect.arrayContaining(["forecast", "api-delegation"]),
    );
    const delegation = Array.from(edges).find(
      (edge) => edge.querySelector("text")?.textContent === "api-delegation",
    );
    await expect(delegation?.querySelector("polygon")).not.toBeNull();
    // Boundary and inner dots both render: the edge names real ports.
    const portLabels = Array.from(
      canvasElement.querySelectorAll("[data-testid='diagram-port'] text"),
    ).map((text) => text.textContent);
    await expect(portLabels).toEqual(
      expect.arrayContaining(["out", "api", "http"]),
    );
  },
};
