import { beforeAll, describe, expect, it } from "vitest";
import { sceneOf } from "../../../../../testing/sceneOf";
import { initWasmForTests } from "../../../../../testing/wasmInit";
import { drawingOf, noteBounds, portOpacity } from "./drawing";
import { buildReadOnlyScene, type DiagramPort } from "./scene";

beforeAll(initWasmForTests);

const box = (x: number) => ({ x, y: 0, width: 100, height: 60 });
const nodes = [
  {
    label: "sensor",
    box: box(0),
    ports: [
      { label: "unused", role: "provider" as const },
      { label: "out", role: "provider" as const },
    ],
  },
  {
    label: "cpu",
    box: box(300),
    ports: [{ label: "in", role: "consumer" as const }],
  },
];

describe("drawingOf", () => {
  const scene = buildReadOnlyScene(
    sceneOf({
      nodes,
      edges: [
        { label: "to a box that is missing", from: 0, to: 7 },
        { label: "wire", from: 0, to: 1, fromPort: "out", toPort: "in" },
      ],
    }),
  );
  scene.lines = [
    {
      id: "guide",
      kind: "guide",
      points: [
        { x: 50, y: 60 },
        { x: 50, y: 90 },
      ],
    },
  ];

  it("puts everything next to its place", () => {
    const { nodes, lines, edges } = drawingOf(scene);
    const wire = scene.edges[1];
    expect(nodes.map(({ node }) => node)).toEqual(scene.nodes);
    expect(nodes.map(({ label }) => label.text.x)).toEqual([50, 50]);
    expect(nodes.map(({ ports }) => ports)).toMatchObject([
      [
        {
          port: scene.nodes[0]?.ports[1],
          at: { x: 100, y: 40 },
          side: "right",
          edges: [wire],
        },
      ],
      [{ port: scene.nodes[1]?.ports[0], side: "left", edges: [wire] }],
    ]);
    expect(lines).toEqual([
      { line: scene.lines?.[0], path: "M 50,60 L 50,90" },
    ]);
    expect(edges).toMatchObject([{ edge: wire, heads: [expect.any(String)] }]);
  });

  it("draws a scene once", () => {
    expect(drawingOf(scene)).toBe(drawingOf(scene));
    expect(drawingOf({ ...scene })).not.toBe(drawingOf(scene));
  });
});

describe("portOpacity", () => {
  const cases: [string, number, Partial<DiagramPort>, number[], number][] = [
    ["is solid at rest", 1, {}, [1], 1],
    ["fades with its connection", 1, {}, [0.25], 0.25],
    ["follows the strongest connection", 1, {}, [0.2, 0.75], 0.75],
    ["fades with its box", 0.5, {}, [0.5], 0.25],
    ["needs no connection if it is shown", 0.5, { visible: true }, [0.2], 0.5],
    ["fades by itself", 1, { visible: true, opacity: 0.3 }, [1], 0.3],
  ];

  it.each(cases)("%s", (_, ofBox, port, ofEdges, expected) => {
    const scene = buildReadOnlyScene(
      sceneOf({
        nodes,
        edges: ofEdges.map((_, i) => ({
          label: `wire ${String(i)}`,
          from: 0,
          to: 1,
          fromPort: "out",
        })),
      }),
    );
    for (const node of scene.nodes) node.opacity = ofBox;
    for (const [i, opacity] of ofEdges.entries()) {
      Object.assign(scene.edges[i] ?? {}, { opacity });
    }
    Object.assign(scene.nodes[0]?.ports[1] ?? {}, port);

    const drawn = drawingOf(scene).nodes[0];
    const [only] = drawn?.ports ?? [];
    if (!drawn || !only) throw new Error("the port is not drawn");
    expect(portOpacity(drawn.node, only)).toBe(expected);
  });
});

describe("noteBounds", () => {
  it("takes a note without a scale at its normal size", () => {
    const note = { text: "a note", x: 10, y: 20 };
    const normal = noteBounds(note);
    expect(normal).toEqual(noteBounds({ ...note, scale: 1 }));
    expect(noteBounds({ ...note, scale: 2 })).not.toEqual(normal);
  });
});
