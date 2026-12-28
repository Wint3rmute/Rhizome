import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { initWasmForTests } from "../../../../../testing/wasmInit";
import type { DiagramNote, DiagramScene } from "./scene";
import { createDiagramTransition } from "./transition.svelte";

const DURATION_MS = 100;
const camera = { x: 0, y: 0, zoom: 1 };

let now = 0;
let frame: FrameRequestCallback | null = null;

beforeAll(initWasmForTests);

beforeEach(() => {
  now = 0;
  frame = null;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frame = callback;
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {
    frame = null;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function playTo(ms: number): void {
  now = ms;
  frame?.(now);
}

/** A freshly built scene, like the one each Flow step gets. */
function sceneWith(...texts: string[]): DiagramScene {
  return {
    nodes: [],
    edges: [],
    notes: texts.map((text, index) => ({
      id: `note-${String(index)}`,
      index,
      text,
      x: 0,
      y: index * 40,
      scale: 1,
      selected: false,
    })),
    overlays: [],
  };
}

function opacities(notes: readonly DiagramNote[]): [string, number][] {
  return notes.map((note) => [note.text, note.opacity ?? 1]);
}

const glide = { transition: true, moveCamera: true, durationMs: DURATION_MS };

function openedOn(viewKey: string, scene: DiagramScene) {
  const stage = createDiagramTransition();
  stage.show(scene, camera, { viewKey, transition: false, moveCamera: true });
  return stage;
}

it("keeps annotations solid while the camera moves within one view", () => {
  const stage = openedOn("a", sceneWith("hello"));
  // A Flow step on the same view.
  stage.show(
    sceneWith("hello"),
    { ...camera, zoom: 2 },
    {
      ...glide,
      viewKey: "a",
    },
  );
  playTo(50);
  expect(stage.settling).toBe(true);
  expect(opacities(stage.scene.notes)).toEqual([["hello", 1]]);
});

it("keeps annotations solid on zoom to fill, which names no view", () => {
  const scene = sceneWith("hello");
  const stage = openedOn("a", scene);
  stage.show(scene, { ...camera, zoom: 2 }, glide);
  playTo(50);
  expect(stage.settling).toBe(true);
  expect(opacities(stage.scene.notes)).toEqual([["hello", 1]]);
});

it("fades annotations out and in when the view changes", () => {
  const stage = openedOn("a", sceneWith("hello"));
  stage.show(sceneWith("hello"), camera, { ...glide, viewKey: "b" });
  playTo(50);
  expect(opacities(stage.scene.notes)).toEqual([
    ["hello", 0],
    ["hello", 0],
  ]);
});

it("finishes a view switch smoothly when zoom to fill interrupts it", () => {
  const next = sceneWith("new");
  const stage = openedOn("a", sceneWith("old"));
  stage.show(next, camera, { ...glide, viewKey: "b" });
  // Arriving annotations are half faded in at 80% of the time.
  playTo(80);
  stage.show(next, { ...camera, zoom: 2 }, glide);
  const [, before] = stage.scene.notes;
  expect(before?.opacity).toBeCloseTo(0.5);

  playTo(81);
  const visible = stage.scene.notes.filter((note) => note.opacity !== 0);
  expect(visible.map((note) => note.text)).toEqual(["new"]);
  expect(visible[0]?.opacity).toBeCloseTo(0.5, 1);

  playTo(180);
  expect(stage.scene).toBe(next);
});

it("does not fade a note both views share when zoom to fill interrupts", () => {
  const next = sceneWith("shared");
  const stage = openedOn("a", sceneWith("shared"));
  stage.show(next, camera, { ...glide, viewKey: "b" });
  playTo(80);
  stage.show(next, { ...camera, zoom: 2 }, glide);
  for (const ms of [81, 100, 120, 140, 160]) {
    playTo(ms);
    const strongest = Math.max(
      ...stage.scene.notes.map((note) => note.opacity ?? 1),
    );
    expect(strongest).toBeGreaterThanOrEqual(0.5);
  }
});

/** The first box of a scene, and the camera, as they are on screen. */
function onScreen(stage: ReturnType<typeof createDiagramTransition>) {
  return { x: stage.scene.nodes[0]?.box.x, camera: stage.camera };
}

function sceneAt(x: number, selected = false): DiagramScene {
  return {
    nodes: [
      {
        id: "router",
        index: 0,
        label: "router",
        box: { x, y: 0, width: 100, height: 100, textAlign: "center" },
        selected,
        dimmed: false,
        reparentTarget: false,
        ports: [],
        handles: "none",
      },
    ],
    edges: [],
    notes: [],
    overlays: [],
  };
}

it("glides on to where the view ends up when that changes on the way", () => {
  const stage = openedOn("a", sceneAt(0));
  stage.show(sceneAt(100), camera, { ...glide, viewKey: "b" });
  // The page around the diagram gave it another size, for example.
  const end = sceneAt(200);
  stage.retarget(end, { ...camera, x: 40 });
  expect(onScreen(stage)).toEqual({ x: 0, camera });
  playTo(50);
  expect(onScreen(stage)).toEqual({ x: 100, camera: { ...camera, x: 20 } });
  playTo(100);
  expect(stage.scene).toBe(end);
  expect(stage.settling).toBe(false);
});

it("keeps the picture still when its host scrolls as a glide starts", () => {
  const stage = openedOn("a", sceneAt(0));
  const end = { x: 10, y: 0, zoom: 1 };
  stage.show(sceneAt(0), end, { ...glide, viewKey: "b" });
  stage.hold(60, -20);
  expect(stage.camera).toEqual({ x: -60, y: 20, zoom: 1 });
  playTo(50);
  expect(stage.camera).toEqual({ x: -25, y: 10, zoom: 1 });
  playTo(100);
  expect(stage.camera).toEqual(end);
  // At rest the camera is where the host wants it.
  stage.hold(60, -20);
  expect(stage.camera).toEqual(end);
});
