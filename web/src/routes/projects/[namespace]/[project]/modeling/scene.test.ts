import { describe, expect, it } from "vitest";
import { buildEditorScene, buildReadOnlyScene } from "./scene";
import { sceneOf } from "../../../../../testing/sceneOf";

const box = (x: number, y: number) => ({
  x,
  y,
  width: 100,
  height: 60,
});

const shown = sceneOf({
  nodes: [
    {
      label: "a",
      index: 3,
      box: box(0, 0),
      ports: [
        { label: "out", role: "provider" },
        { label: "usb", role: "peer", visible: true },
      ],
    },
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
      { type: "rubber-band", from: { x: 0, y: 0 }, to: { x: 8, y: 9 } },
    ]);
  });

  it("shows every handle and port while a connection is drawn", () => {
    const scene = buildEditorScene(shown, {
      selectedNodeIndexes: new Set(),
      connectHandles: "all",
      selectedNoteIndexes: new Set(),
      reparentTargetIndex: null,
      selectedEdgeLabel: null,
      realizingEdgeLabels: new Set(),
    });

    expect(scene.nodes.map((node) => node.handles)).toEqual(["both", "both"]);
    expect(scene.nodes[0]?.ports).toEqual([
      { label: "out", role: "provider", visible: true },
      { label: "usb", role: "peer", visible: true },
    ]);
    expect(scene.overlays).toEqual([]);
  });
});
