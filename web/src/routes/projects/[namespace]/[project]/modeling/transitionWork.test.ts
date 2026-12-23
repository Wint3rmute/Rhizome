// Work budget for diagram view transitions.
//
// Timing a transition on a shared CI runner is noise, so this test counts
// work instead. It plays one view switch frame by frame (fixed 16 ms steps)
// through the real blend engine and renders each frame's DiagramCanvas with
// Svelte's server renderer, which runs the canvas's per-frame JS (port
// layout, edge routing, labels) without a browser. V8's precise coverage
// counts every JS basic block that runs; for the same code and input that
// number is identical on every run and every machine.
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
import { expect, test } from "vitest";
import { advance, frameAt } from "./blend";
import DiagramCanvas from "./DiagramCanvas.svelte";
import { buildReadOnlyScene, type DiagramScene } from "./scene";
import type {
  DiagramStaticBox,
  DiagramStaticComponent,
  DiagramStaticConnection,
  DiagramStaticPort,
} from "./types";

// The server renderer runs a template's `{const x = $derived(…)}` as a function
// call, which counts here. In a browser it compiles to the same code as the
// `{@const x = …}` it replaced, so such a tag costs nothing there.
const BUDGET = 236_474;
const TOLERANCE = 0.02;
const FRAME_MS = 16;
const DURATION_MS = 400;

// A synthetic system: CONTAINERS subsystems with CHILDREN parts each. Parts
// talk to their siblings and to the next subsystem's parts through ports.
const CONTAINERS = 6;
const CHILDREN = 5;

interface Fixture {
  components: DiagramStaticComponent[];
  connections: DiagramStaticConnection[];
  ids: string[];
}

function fixture(): Fixture {
  const components: DiagramStaticComponent[] = [];
  const ids: string[] = [];
  const connections: DiagramStaticConnection[] = [];
  const child = (c: number, k: number) => CONTAINERS + c * CHILDREN + k;
  for (let c = 0; c < CONTAINERS; c += 1) {
    components.push({ label: `subsystem-${String(c)}`, icon: "microchip" });
    ids.push(`sys/${String(c)}`);
  }
  for (let c = 0; c < CONTAINERS; c += 1) {
    for (let k = 0; k < CHILDREN; k += 1) {
      const ports: DiagramStaticPort[] = [
        { label: "out", role: "provider" },
        { label: "in", role: "consumer" },
      ];
      components.push({
        label: `part-${String(c)}-${String(k)}`,
        parent_component_index: c,
        ports,
      });
      ids.push(`sys/${String(c)}/${String(k)}`);
      if (k > 0) {
        connections.push({
          from: child(c, k - 1),
          to: child(c, k),
          label: `bus-${String(c)}-${String(k)}`,
          fromPort: "out",
          toPort: "in",
        });
      }
    }
    if (c > 0) {
      connections.push({
        from: child(c - 1, CHILDREN - 1),
        to: child(c, 0),
        label: `link-${String(c)}`,
        fromPort: "out",
        toPort: "in",
      });
      connections.push({ from: c - 1, to: c, label: `top-${String(c)}` });
    }
  }
  return { components, connections, ids };
}

// Overview: subsystems only, in a row.
function overviewBoxes(): Record<number, DiagramStaticBox> {
  const boxes: Record<number, DiagramStaticBox> = {};
  for (let c = 0; c < CONTAINERS; c += 1) {
    boxes[c] = {
      x: c * 260,
      y: 0,
      width: 200,
      height: 100,
      textAlign: "center",
    };
  }
  return boxes;
}

// Detail: subsystems open as containers in a grid, parts inside them.
function detailBoxes(): Record<number, DiagramStaticBox> {
  const boxes: Record<number, DiagramStaticBox> = {};
  for (let c = 0; c < CONTAINERS; c += 1) {
    const x = (c % 3) * 900;
    const y = Math.floor(c / 3) * 400;
    boxes[c] = { x, y, width: 820, height: 320, textAlign: "top-center" };
    for (let k = 0; k < CHILDREN; k += 1) {
      boxes[CONTAINERS + c * CHILDREN + k] = {
        x: x + 30 + k * 155,
        y: y + 120,
        width: 120,
        height: 80,
        textAlign: "center",
      };
    }
  }
  return boxes;
}

function scene(
  f: Fixture,
  boxes: Record<number, DiagramStaticBox>,
): DiagramScene {
  return buildReadOnlyScene({ ...f, boxes, portsByIndex: {} });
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
  const f = fixture();
  const overview = scene(f, overviewBoxes());
  const detail = scene(f, detailBoxes());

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
    { scene: overview, camera: { x: 0, y: 0, zoom: 1 } },
    { scene: detail, camera: { x: 100, y: 50, zoom: 0.5 } },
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
