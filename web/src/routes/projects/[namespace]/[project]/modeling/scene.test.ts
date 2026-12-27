import { describe, expect, it } from "vitest";
import {
  buildEditorScene,
  buildReadOnlyScene,
  type DiagramNode,
  layoutScenePorts,
  portEdgeSummary,
  portLabelOpacity,
  portsUsedByEdges,
} from "./scene";
import { computePortPositions } from "./geometry";
import { sceneOf } from "../../../../../testing/sceneOf";

const box = (x: number, y: number) => ({
  x,
  y,
  width: 100,
  height: 60,
});

const shown = sceneOf({
  nodes: [
    { label: "a", index: 3, box: box(0, 0) },
    { label: "b", index: 4, parentIndex: 3, box: box(200, 0) },
  ],
  edges: [
    { label: "bus", from: 3, to: 4 },
    { label: "wire", from: 3, to: 4, arrow: "both" },
    { label: "spare", from: 3, to: 4 },
  ],
  notes: [
    { text: "hi", x: 4, y: 8 },
    { text: "scaled", x: 1, y: 2, scale: 2 },
  ],
});

describe("buildReadOnlyScene", () => {
  it("keeps what the view shows, with nothing selected", () => {
    const scene = buildReadOnlyScene(shown);
    expect(scene).toMatchObject(shown);
    for (const { selected } of [
      ...scene.nodes,
      ...scene.edges,
      ...scene.notes,
    ]) {
      expect(selected).toBe(false);
    }
    expect(
      scene.nodes.map(({ dimmed, reparentTarget, handles }) => [
        dimmed,
        reparentTarget,
        handles,
      ]),
    ).toEqual([
      [false, false, "none"],
      [false, false, "none"],
    ]);
    expect(scene.notes.map((note) => note.index)).toEqual([0, 1]);
    expect(scene.overlays).toEqual([]);
  });

  it("keeps the lines and the selected hop of a breakdown", () => {
    const edges = shown.edges.map((edge) => ({ ...edge, selected: true }));
    const lines = [{ id: "guide", kind: "guide" as const, points: [] }];
    expect(buildReadOnlyScene({ ...shown, edges, lines })).toMatchObject({
      edges,
      lines,
    });
  });

  it("dims the nodes that its host asks for", () => {
    const scene = buildReadOnlyScene(shown, (node) => node.label === "b");
    expect(scene.nodes.map((node) => node.dimmed)).toEqual([false, true]);
  });
});

describe("buildEditorScene", () => {
  it("adds what the user is doing to what the view shows", () => {
    const scene = buildEditorScene(shown, {
      selectedNodeIndexes: new Set([4]),
      connectHandles: new Set([3]),
      selectedNoteIndexes: new Set([0]),
      reparentTargetIndex: 4,
      selectedEdgeLabel: "bus",
      realizingEdgeLabels: new Set(["wire", "not-in-view"]),
      marquee: { x: 1, y: 2, width: 3, height: 4 },
      rubberBand: { from: { x: 0, y: 0 }, to: { x: 8, y: 9 } },
    });

    const [bus, ...others] = shown.edges;
    expect(scene).toMatchObject({
      ...shown,
      edges: [{ ...bus, selected: true }, ...others],
    });
    expect(scene.nodes[0]).toMatchObject({
      handles: "both",
      selected: false,
      reparentTarget: false,
    });
    expect(scene.nodes[1]).toMatchObject({
      handles: "resize",
      selected: true,
      reparentTarget: true,
    });
    expect(
      scene.edges.map((edge) => [edge.label, edge.selected, edge.realizing]),
    ).toEqual([
      ["bus", true, false],
      ["wire", false, true],
      ["spare", false, false],
    ]);
    expect(scene.notes.map((note) => [note.index, note.selected])).toEqual([
      [0, true],
      [1, false],
    ]);
    expect(scene.overlays).toEqual([
      { type: "marquee", box: { x: 1, y: 2, width: 3, height: 4 } },
      {
        type: "rubber-band",
        from: { x: 0, y: 0 },
        to: { x: 8, y: 9 },
        orientation: "horizontal",
      },
    ]);
  });

  it("shows connect handles on every node while a connection drag is active", () => {
    const scene = buildEditorScene(shown, {
      selectedNodeIndexes: new Set(),
      connectHandles: "all",
      selectedNoteIndexes: new Set(),
      reparentTargetIndex: null,
      selectedEdgeLabel: null,
      realizingEdgeLabels: new Set(),
    });

    expect(scene.nodes.map((node) => node.handles)).toEqual(["both", "both"]);
    expect(scene.overlays).toEqual([]);
  });
});

describe("portsUsedByEdges", () => {
  it("collects endpoint ports named by edges at a node", () => {
    const edges = [
      { from: 0, to: 1, fromPort: "out", toPort: "in" },
      { from: 0, to: 2, fromPort: "out" },
    ];
    expect(portsUsedByEdges(edges, 0)).toEqual(new Set(["out"]));
    expect(portsUsedByEdges(edges, 1)).toEqual(new Set(["in"]));
    expect(portsUsedByEdges(edges, 2)).toEqual(new Set());
  });

  it("ignores edges that name no ports", () => {
    const edges = [{ from: 0, to: 1 }];
    expect(portsUsedByEdges(edges, 0)).toEqual(new Set());
    expect(portsUsedByEdges(edges, 1)).toEqual(new Set());
  });

  it("ignores edges at other nodes", () => {
    const edges = [{ from: 1, to: 2, fromPort: "x", toPort: "y" }];
    expect(portsUsedByEdges(edges, 0)).toEqual(new Set());
  });
});

describe("portLabelOpacity", () => {
  it("counts resting edges (no opacity) as fully shown", () => {
    const edges = [{ from: 0, to: 1, fromPort: "out", toPort: "in" }];
    expect(portLabelOpacity(edges, 0)).toEqual(new Map([["out", 1]]));
    expect(portLabelOpacity(edges, 1)).toEqual(new Map([["in", 1]]));
  });

  it("rides the naming edge's tween opacity, both directions", () => {
    const leaving = [{ from: 0, to: 1, fromPort: "out", opacity: 0.25 }];
    expect(portLabelOpacity(leaving, 0)).toEqual(new Map([["out", 0.25]]));
    const arriving = [{ from: 0, to: 1, toPort: "in", opacity: 0.75 }];
    expect(portLabelOpacity(arriving, 1)).toEqual(new Map([["in", 0.75]]));
  });

  it("keeps the strongest naming edge so shared ports never dip", () => {
    const edges = [
      { from: 0, to: 1, fromPort: "out", opacity: 0.2 },
      { from: 0, to: 2, fromPort: "out", opacity: 1 },
    ];
    expect(portLabelOpacity(edges, 0)).toEqual(new Map([["out", 1]]));
  });

  it("names nothing when no edge names a port at the node", () => {
    expect(portLabelOpacity([{ from: 0, to: 1 }], 0)).toEqual(new Map());
    expect(
      portLabelOpacity(
        [{ from: 1, to: 2, fromPort: "x", toPort: "y", opacity: 0.5 }],
        0,
      ),
    ).toEqual(new Map());
  });
});

describe("portEdgeSummary", () => {
  const edges = [
    { from: 0, to: 1, fromPort: "out", toPort: "in", selected: false },
    { from: 0, to: 2, fromPort: "out", opacity: 0.2, selected: true },
    {
      from: 2,
      to: 2,
      fromPort: "a",
      toPort: "b",
      opacity: 0.5,
      selected: false,
    },
    { from: 1, to: 0, selected: true },
  ];

  it("matches the per-node helpers for every node in one pass", () => {
    const summary = portEdgeSummary(edges);
    for (const index of [0, 1, 2]) {
      expect(summary.get(index)?.used).toEqual(portsUsedByEdges(edges, index));
      expect(summary.get(index)?.fades).toEqual(portLabelOpacity(edges, index));
      expect(summary.get(index)?.selected).toEqual(
        portsUsedByEdges(
          edges.filter((edge) => edge.selected),
          index,
        ),
      );
    }
  });

  it("has no entry for a node no edge names a port of", () => {
    expect(portEdgeSummary(edges).has(3)).toBe(false);
  });
});

describe("layoutScenePorts", () => {
  const node = (
    id: string,
    index: number,
    x: number,
    ports: DiagramNode["ports"],
  ): DiagramNode => ({
    id,
    index,
    label: id,
    box: { x, y: 10, width: 100, height: 60, textAlign: "center" },
    selected: false,
    dimmed: false,
    reparentTarget: false,
    ports,
    handles: "none",
  });

  it("places each node's ports locally and anchors them in world space", () => {
    const ports: DiagramNode["ports"] = [
      { label: "in", role: "consumer", visible: false },
      { label: "out", role: "provider", visible: false },
    ];
    const { perNode, anchors } = layoutScenePorts([node("a", 0, 40, ports)]);
    const local = computePortPositions(100, 60, ports);
    expect(perNode[0]?.ports).toEqual(local);
    expect(anchors.get(0)?.get("out")).toEqual({
      x: 40 + (local[1]?.x ?? NaN),
      y: 10 + (local[1]?.y ?? NaN),
      side: "right",
    });
  });

  it("does not let a portless node hide another node's anchors on its index", () => {
    const { perNode, anchors } = layoutScenePorts([
      node("leaving", 0, 0, [{ label: "p", role: "peer", visible: false }]),
      node("arriving", 0, 200, []),
    ]);
    expect(perNode[1]?.ports).toEqual([]);
    expect(anchors.get(0)?.has("p")).toBe(true);
  });

  it("collects the mid-transition fade of shown ports", () => {
    const { perNode } = layoutScenePorts([
      node("a", 0, 0, [
        { label: "eth", role: "peer", visible: true, opacity: 0.25 },
        { label: "wg", role: "peer", visible: true },
      ]),
    ]);
    expect(perNode[0]?.fades).toEqual(new Map([["eth", 0.25]]));
  });
});
