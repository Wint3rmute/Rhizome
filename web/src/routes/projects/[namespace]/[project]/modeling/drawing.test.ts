import { draw_note } from "rhizome";
import { render } from "svelte/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { sceneOf } from "../../../../../testing/sceneOf";
import { initWasmForTests } from "../../../../../testing/wasmInit";
import { advance, frameAt, sceneBounds } from "./blend";
import DiagramCanvas from "./DiagramCanvas.svelte";
import { drawingOf, noteBounds, noteDrawing, portOpacity } from "./drawing";
import { buildReadOnlyScene, type DiagramPort } from "./scene";

// Counts how often Rust lays out a note.
vi.mock("rhizome", async (importOriginal) => {
  const wasm = await importOriginal<typeof import("rhizome")>();
  return { ...wasm, draw_note: vi.fn(wasm.draw_note) };
});
const layouts = vi.mocked(draw_note);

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

  it("tweens a guide from its drawn path without changing the source scene", () => {
    const { lines, edges } = drawingOf(scene);
    const route = edges[0]?.path;
    const tweenPath = vi.fn((path: string) => route ?? path);
    const frame = {
      ...scene,
      lines: scene.lines?.map((line) => ({ ...line, tweenPath })),
    };
    expect(drawingOf(frame).lines[0]?.path).toBe(route);
    expect(tweenPath).toHaveBeenCalledWith(lines[0]?.path);
    expect(drawingOf(scene).lines[0]?.path).toBe("M 50,60 L 50,90");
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

describe("a note", () => {
  it("is as large as its text and its scale say", () => {
    const note = { text: "# Ingest\n`path`", x: 10, y: 20 };
    const normal = noteBounds(note);
    expect(normal).toEqual(noteBounds({ ...note, scale: 1 }));
    const large = noteBounds({ ...note, scale: 2 });
    expect(large.width).toBeCloseTo(normal.width * 2);
    expect(large.x - note.x).toBeCloseTo((normal.x - note.x) * 2);
    const wider = noteBounds({ ...note, text: "# WWWWWW\n`path`" });
    expect(wider.width).toBeGreaterThan(normal.width);
  });

  it("is laid out once, however it is moved, scaled and faded", () => {
    layouts.mockClear();
    const notes = (text: string, x: number, scale: number) =>
      buildReadOnlyScene(sceneOf({ notes: [{ text, x, y: 0, scale }] }));
    const from = notes("**here** at first", 0, 1);
    const to = notes("`there` at last", 500, 3);
    const { tween } = advance(
      { scene: from, camera: { x: 0, y: 0, zoom: 1 } },
      { scene: to, camera: { x: 100, y: 50, zoom: 0.5 } },
      {
        transition: true,
        moveCamera: true,
        reducedMotion: false,
        now: 0,
        tween: null,
        durationMs: 400,
      },
    );
    if (!tween) throw new Error("expected a tween");
    let html = "";
    for (let now = 0; now <= 400; now += 16) {
      const { scene } = frameAt(tween, now);
      html += render(DiagramCanvas, { props: { scene } }).body;
      sceneBounds(scene);
    }
    expect(html).toContain("at first");
    expect(html).toContain("at last");
    expect(layouts.mock.calls).toEqual([
      ["**here** at first"],
      ["`there` at last"],
    ]);
  });

  it("is laid out again only after a thousand others", () => {
    const first = noteDrawing("first");
    for (let i = 0; i < 999; i += 1) noteDrawing(`note ${String(i)}`);
    expect(noteDrawing("first")).toBe(first);
    noteDrawing("one more");
    expect(noteDrawing("first")).not.toBe(first);
  });
});
