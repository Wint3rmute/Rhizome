// Work budget for diagram view transitions.
//
// Timing a transition on a shared CI runner is noise, so this test counts
// work instead. It plays one view switch frame by frame (fixed 16 ms steps)
// through the real blend engine and renders each frame's DiagramCanvas with
// Svelte's server renderer, which runs the canvas's per-frame JS without a
// browser. V8's precise coverage counts every JS basic block that runs; for
// the same code and input that number is identical on every run and every
// machine. What Rust does in a frame (where everything goes) is not counted.
//
// The count must stay within TOLERANCE of BUDGET. More work fails as a
// regression. Less work fails too, so an optimization is locked in by
// lowering BUDGET to the number in the failure message.
//
// Precise coverage is per process, so taking it here resets the counters
// `--coverage` collects: code that only this file runs is under-reported in
// the coverage report. Everything it runs is covered by other tests.
import inspector from "node:inspector/promises";
import { render } from "svelte/server";
import { beforeAll, expect, test } from "vitest";
import { advance, frameAt } from "./blend";
import DiagramCanvas from "./DiagramCanvas.svelte";
import { buildReadOnlyScene } from "./scene";
import {
  type NodeDraft,
  type SceneDraft,
  sceneOf,
} from "../../../../../testing/sceneOf";
import { initWasmForTests } from "../../../../../testing/wasmInit";

beforeAll(initWasmForTests);

// The server renderer runs a template's `{const x = $derived(…)}` as a function
// call, which counts here. In a browser it compiles to the same code as the
// `{@const x = …}` it replaced, so such a tag costs nothing there.
const BUDGET = 110_983;
const TOLERANCE = 0.02;
const FRAME_MS = 16;
const DURATION_MS = 400;

// A synthetic system: CONTAINERS subsystems with CHILDREN parts each. Parts
// talk to their siblings and to the next subsystem's parts through ports.
const CONTAINERS = 6;
const CHILDREN = 5;

type Draft<List extends keyof SceneDraft> = NonNullable<
  SceneDraft[List]
>[number];

const subsystem = (c: number, box: NodeDraft["box"]): NodeDraft => ({
  id: `sys/${String(c)}`,
  label: `subsystem-${String(c)}`,
  icon: "microchip",
  box,
});

const between = (c: number): Draft<"edges"> => ({
  from: c - 1,
  to: c,
  label: `top-${String(c)}`,
});

// Subsystems only, in a row.
function overview(): SceneDraft {
  const each = Array.from({ length: CONTAINERS }, (_, c) => c);
  return {
    nodes: each.map((c) =>
      subsystem(c, { x: c * 260, y: 0, width: 200, height: 100 }),
    ),
    edges: each.slice(1).map(between),
  };
}

// Subsystems open as containers in a grid, parts inside them.
function detail(): SceneDraft {
  const nodes: NodeDraft[] = [];
  const parts: NodeDraft[] = [];
  const edges: Draft<"edges">[] = [];
  const part = (c: number, k: number) => CONTAINERS + c * CHILDREN + k;
  const wire = (from: number, to: number, label: string) =>
    edges.push({ from, to, label, fromPort: "out", toPort: "in" });
  for (let c = 0; c < CONTAINERS; c += 1) {
    const x = (c % 3) * 900;
    const y = Math.floor(c / 3) * 400;
    const box = { x, y, width: 820, height: 320 };
    nodes.push(subsystem(c, { ...box, textAlign: "top-center" }));
    for (let k = 0; k < CHILDREN; k += 1) {
      parts.push({
        id: `sys/${String(c)}/${String(k)}`,
        label: `part-${String(c)}-${String(k)}`,
        parentIndex: c,
        ports: [
          { label: "out", role: "provider" },
          { label: "in", role: "consumer" },
        ],
        box: { x: x + 30 + k * 155, y: y + 120, width: 120, height: 80 },
      });
      if (k > 0) {
        wire(part(c, k - 1), part(c, k), `bus-${String(c)}-${String(k)}`);
      }
    }
    if (c > 0) {
      wire(part(c - 1, CHILDREN - 1), part(c, 0), `link-${String(c)}`);
      edges.push(between(c));
    }
  }
  return { nodes: [...nodes, ...parts], edges };
}

interface ScriptCoverage {
  url: string;
  functions: { ranges: { count: number }[] }[];
}

/** Basic blocks run per app source file (tests and dependencies left out). */
function blocksByFile(scripts: ScriptCoverage[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const script of scripts) {
    const at = script.url.indexOf("/src/");
    if (at < 0 || script.url.includes("/node_modules/")) continue;
    if (script.url.includes(".test.")) continue;
    let total = 0;
    for (const fn of script.functions) {
      for (const range of fn.ranges) total += range.count;
    }
    if (total > 0) out.set(script.url.slice(at + 1), total);
  }
  return out;
}

test("a view switch stays within its work budget", async () => {
  const from = buildReadOnlyScene(sceneOf(overview()));
  const to = buildReadOnlyScene(sceneOf(detail()));

  const session = new inspector.Session();
  session.connect();
  await session.post("Profiler.enable");
  // Counting has to be on before the code gets hot: V8 does not count
  // functions it optimized earlier. Under `--coverage` it already is.
  await session.post("Profiler.startPreciseCoverage", {
    callCount: true,
    detailed: true,
  });
  // Taking coverage resets the counters.
  await session.post("Profiler.takePreciseCoverage");

  const start = advance(
    { scene: from, camera: { x: 0, y: 0, zoom: 1 } },
    { scene: to, camera: { x: 100, y: 50, zoom: 0.5 } },
    {
      transition: true,
      moveCamera: true,
      reducedMotion: false,
      now: 0,
      tween: null,
      durationMs: DURATION_MS,
    },
  );
  const tween = start.tween;
  if (!tween) throw new Error("expected a tween");
  let frames = 0;
  let html = 0;
  for (let now = FRAME_MS; ; now += FRAME_MS) {
    const frame = frameAt(tween, now);
    // `body` is lazy: reading it is what renders.
    html += render(DiagramCanvas, { props: { scene: frame.scene } }).body
      .length;
    frames += 1;
    if (frame.done) break;
  }

  const { result } = await session.post("Profiler.takePreciseCoverage");
  session.disconnect();

  const byFile = blocksByFile(result);
  const blocks = [...byFile.values()].reduce((sum, n) => sum + n, 0);
  const breakdown = [...byFile]
    .sort((a, b) => b[1] - a[1])
    .map(([file, n]) => `  ${file}: ${String(n)}`)
    .join("\n");
  const ratio = blocks / BUDGET;
  const message =
    `${String(blocks)} blocks vs BUDGET ${String(BUDGET)} ` +
    `(${((ratio - 1) * 100).toFixed(1)}%). ` +
    (ratio > 1
      ? "The transition does more work than before."
      : "The transition got cheaper: set BUDGET to lock it in.") +
    `\n${breakdown}`;

  expect(frames).toBe(DURATION_MS / FRAME_MS);
  expect(html).toBeGreaterThan(0);
  expect(ratio, message).toBeGreaterThanOrEqual(1 - TOLERANCE);
  expect(ratio, message).toBeLessThanOrEqual(1 + TOLERANCE);
});
