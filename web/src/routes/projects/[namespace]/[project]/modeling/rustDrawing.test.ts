// `rhizome render` draws views and breakdowns in Rust (`crates/rhizome-render`).
// That crate also tells the web app what each of them shows. Until it draws for
// the web app too, this keeps both in step: every line and text must go to the
// same place in Rust and in the TypeScript in this folder.
import fc from "fast-check";
import init, { type ModelJS, type Scene } from "rhizome";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import {
  compile_system,
  get_example_projects,
  parse_views,
  view_scene,
  type ViewDefinition,
} from "../../../../../rhizome_wasm_wrapper";
import { isProjectSource, isViewSource } from "../../../../../vfs/compile";
import { connectionIndex } from "../connections/breakdown";
import {
  annotationSvgLines,
  type AnnotationSpan,
  type AnnotationSvgLine,
} from "./annotationMarkdown";
import {
  annotationBounds,
  labelHangingY,
  nodeFontSizePx,
  nodeLabelLayout,
  roundedPath,
} from "./geometry";
import { layoutToView, viewsToLayout } from "./persistence";
import {
  boxesByIndex,
  buildReadOnlyScene,
  type DiagramNode,
  type DiagramScene,
  layoutSceneEdges,
  layoutScenePorts,
  portEdgeSummary,
} from "./scene";
import { monoWidth } from "./tag";

/** What Rust and TypeScript are compared by. */
interface Drawing {
  nodes: { label: unknown; ports: { label: string }[] }[];
  lines: { path: string }[];
  edges: { path: string; heads: string[]; name: unknown }[];
  notes: { lines: unknown[]; bounds: unknown }[];
}

/** The numbers and letters of an SVG path or point list. */
function parts(text: string): (string | number)[] {
  return text
    .split(/[ ,]+/)
    .map((part) => (/\d/.test(part) ? Number(part) : part));
}

/** `drawing` with lists for paths and with ports in the order of their names. */
function comparable({ nodes, lines, edges, notes }: Drawing): unknown {
  return {
    nodes: nodes.map(({ label, ports }) => ({
      label,
      ports: ports.toSorted((a, b) => (a.label < b.label ? -1 : 1)),
    })),
    lines: lines.map(({ path }) => parts(path)),
    edges: edges.map(({ path, heads, name }) => ({
      path: parts(path),
      heads: heads.map(parts),
      name,
    })),
    notes,
  };
}

/** `value` with room for rounding: Rust writes three decimals. */
function near(value: unknown): unknown {
  if (typeof value === "number") return expect.closeTo(value, 2);
  if (Array.isArray(value)) return value.map(near);
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, inner]) => [key, near(inner)]),
    );
  }
  return value;
}

function labelOf({ label, icon, box }: DiagramNode) {
  const font = nodeFontSizePx(box.fontSize);
  const layout = nodeLabelLayout(
    box.textAlign,
    label,
    box.width,
    box.height,
    icon !== undefined,
    monoWidth(label, font),
    box.fontSize,
  );
  const { x, anchor } = layout.text;
  const y = labelHangingY(layout.text, font);
  return { icon: layout.icon, text: { x, y, anchor, font } };
}

function lineOf(line: AnnotationSvgLine) {
  const { size = 1, indent = 0, codeBlock = false } = line;
  const marksOf = (span: AnnotationSpan) => [
    ...(span.bold === true || line.bold === true ? ["bold"] : []),
    ...(span.italic === true || line.quote === true ? ["italic"] : []),
    ...(span.strike === true ? ["strike"] : []),
    ...(span.code === true ? ["code"] : []),
    ...(span.link === true ? ["link"] : []),
  ];
  const runs: { text: string; marks: string[]; href: string | undefined }[] =
    [];
  for (const span of line.spans) {
    const run = { text: span.text, marks: marksOf(span), href: span.href };
    const last = runs.at(-1);
    if (last?.href === run.href && last?.marks.join() === run.marks.join()) {
      last.text += run.text;
    } else {
      runs.push(run);
    }
  }
  return { runs, size, indent, codeBlock };
}

/** What the TypeScript in this folder draws. */
function drawnHere(scene: DiagramScene): Drawing {
  const { perNode, anchors } = layoutScenePorts(scene.nodes);
  const edges = layoutSceneEdges(
    scene.edges,
    boxesByIndex(scene.nodes),
    anchors,
  );
  const inUse = portEdgeSummary(edges.map(({ conn }) => conn));
  return {
    nodes: perNode.map(({ node, ports, shown }) => ({
      label: labelOf(node),
      ports: ports
        .filter(
          ({ label }) =>
            shown.has(label) || inUse.get(node.index)?.used.has(label),
        )
        .map(({ label, x, y, side }) => ({
          label,
          at: { x: node.box.x + x, y: node.box.y + y },
          side,
        })),
    })),
    lines: (scene.lines ?? []).map(({ points }) => ({
      path: roundedPath(points, 10),
    })),
    edges: edges.map(({ path, heads, name }) => ({ path, heads, name })),
    notes: scene.notes.map((note) => ({
      lines: annotationSvgLines(note.text).map(lineOf),
      bounds: annotationBounds(note),
    })),
  };
}

function expectSame(drawing: Drawing, scene: Scene): void {
  const here = drawnHere(buildReadOnlyScene(scene));
  expect(comparable(drawing)).toEqual(near(comparable(here)));
}

/** The web app draws `view` as it reads it from a file. */
function expectSameView(view: ViewDefinition, model: ModelJS): void {
  const read = layoutToView(viewsToLayout([view]));
  expectSame(model.view_drawing(view) as Drawing, view_scene(model, read));
}

/** The compiled examples, each with its files. */
function examples() {
  return get_example_projects().map(({ files }) => ({
    files,
    model: modelOf(
      files
        .filter(({ path }) => isProjectSource(path))
        .map(({ path, content }) => ({ filename: path, content })),
    ),
  }));
}

function modelOf(sources: { filename: string; content: string }[]): ModelJS {
  const result = compile_system(sources);
  const model = result.model();
  if (!model) {
    throw new Error(
      result
        .diagnostics()
        .map((d) => d.message)
        .join("\n"),
    );
  }
  return model;
}

// Parts within parts, and ports of every role that stand for a port inside.
// Connections between ports of every role, also with the consumer first.
const BOARD = `
component "core" {
  full_name = "Core"
  port "in" { role = "consumer" }
  port "out" { role = "provider" }
  port "debug" { role = "peer" }
  port "spare" {}
  port "next" { role = "provider" }
}
component "cpu" {
  full_name = "CPU"
  icon      = "cpu"
  color     = "blue"
  border    = "dashed"
  font      = "bold"
  port "bus" { external = true }
  port "result" { external = true }
  port "debug" { external = true }
  port "spare" { external = true }
  instance "core" { source = "core" }
  instance "second-core" { source = "core" }
  connection "feed" {
    from = "./bus"
    to   = "core/in"
  }
  connection "answer" {
    from = "core/out"
    to   = "./result"
  }
  connection "probe" {
    from = "core/debug"
    to   = "./debug"
  }
  connection "reserve" {
    from = "./spare"
    to   = "second-core/spare"
  }
  connection "handover" {
    from = "core/next"
    to   = "second-core/in"
  }
}
component "chip" {
  full_name = "Chip"
  icon      = "no-such-icon"
  port "data" { role = "provider" }
  port "setup" { role = "consumer" }
  port "clock" { role = "peer" }
  port "test" {}
}
component "sensor" {
  full_name = "Sensor"
  instance "chip" { source = "chip" }
}
system "board" {
  full_name = "Board"
  instance "cpu" { source = "cpu" }
  instance "sensor" { source = "sensor" }
  instance "temperature-sensor" { source = "sensor" }
  connection "readings" {
    from = "sensor/chip/data"
    to   = "cpu/bus"
  }
  connection "temperature" {
    from = "temperature-sensor/chip/data"
    to   = "cpu/bus"
  }
  connection "calibration" {
    from = "cpu/result"
    to   = "sensor/chip/setup"
  }
  connection "correction" {
    from = "temperature-sensor/chip/setup"
    to   = "cpu/result"
  }
  connection "sync" {
    from = "sensor/chip/clock"
    to   = "temperature-sensor/chip/clock"
  }
  connection "check" {
    from = "sensor/chip/test"
    to   = "cpu/spare"
  }
}
`;
const COMPONENTS = ["cpu", "cpu/core", "cpu/second-core"].concat(
  ...["sensor", "temperature-sensor"].map((name) => [name, `${name}/chip`]),
);
const PORTS = ["bus", "result", "debug", "spare", "in", "out", "data"].concat([
  "core/in",
  "chip/data",
  "chip/setup",
  "chip/clock",
]);
const CONNECTIONS = ["feed", "handover", "readings", "calibration", "sync"];
const MARKDOWN = [
  "Plain text\non two lines",
  "# Title",
  "### A *slanted* title",
  "**bold**, *italic*, ***both***, ~~gone~~ and `code`",
  "[a **link**](https://example.com/a), [unsafe](javascript:x), https://a.io",
  "- one\n- two\n  - inner\n    - deep\n      - deeper",
  "3. three\n4. four",
  "- [ ] open\n- [x] done",
  "> quoted\n>\n> twice",
  "```js\nlet x = 1;\n\n  x += 1;\n```",
  "| a | b |\n|---|---|\n| 1 | 2 |",
  "|   | b |\n|---|---|\n|   | 42 |\n| 1 |",
  "above\n\n---\n\nbelow",
];

const oneOf = <T>(...values: T[]) => fc.constantFrom(...values);
const between = (min: number, max: number) =>
  fc.integer({ min: min * 4, max: max * 4 }).map((n) => n / 4);
const node = fc.record(
  {
    component: oneOf(...COMPONENTS).map((name) => `board/${name}`),
    x: between(-300, 300),
    y: between(-300, 300),
    width: between(40, 300),
    height: between(40, 300),
    text_align: oneOf("center", "top-center", "top-left"),
    font_size: oneOf("small", "medium", "large", "xl"),
    ports: fc.uniqueArray(
      fc.record(
        {
          port: oneOf(...PORTS),
          side: oneOf("top", "bottom", "left", "right"),
          offset: fc.integer({ min: 0, max: 20 }).map((n) => n / 20),
          visible: fc.boolean(),
        },
        { requiredKeys: ["port"] },
      ),
      { selector: ({ port }) => port },
    ),
  },
  { requiredKeys: ["component", "x", "y"] },
);
const views: fc.Arbitrary<ViewDefinition> = fc.record({
  label: fc.constant("random"),
  system: fc.constant("board"),
  // In any order, some of them more than once.
  nodes: fc.array(node, { maxLength: 16 }),
  connections: fc
    .subarray(CONNECTIONS)
    .map((names) => names.map((name) => ({ connection: name, hidden: true }))),
  annotations: fc.array(
    fc.record({
      text: fc
        .array(oneOf(...MARKDOWN), { maxLength: 4 })
        .map((blocks) => blocks.join("\n\n")),
      x: between(-300, 300),
      y: between(-300, 300),
      scale: between(1, 3),
    }),
    { maxLength: 3 },
  ),
});

beforeAll(async () => {
  const wasmPath = path.resolve(
    __dirname,
    "../../../../../../../crates/rhizome-wasm/pkg/rhizome_wasm_bg.wasm",
  );
  await init({ module_or_path: await fs.readFile(wasmPath) });
});

describe("Drawing in Rust and in TypeScript", () => {
  it("is the same for every view of the examples", () => {
    let count = 0;
    for (const { files, model } of examples()) {
      for (const { content } of files.filter((f) => isViewSource(f.path))) {
        for (const view of parse_views(content)) {
          expectSameView(view, model);
          count += 1;
        }
      }
    }
    expect(count).toBeGreaterThan(20);
  });

  it.each([
    [700, 300],
    [1600, 900],
  ])(
    "is the same for every breakdown of the examples in %d by %d pixels",
    (...area) => {
      let count = 0;
      for (const { model } of examples()) {
        const connections = connectionIndex(model);
        for (const { id } of connections.filter((c) => !c.isDelegation)) {
          const { hops } = model.breakdown(id);
          const sheet = [id, hops.length - 1, hops.length, ...area] as const;
          expectSame(
            model.breakdown_drawing(...sheet) as Drawing,
            model.breakdown_sheet(...sheet).scene,
          );
          count += hops.length;
        }
      }
      expect(count).toBeGreaterThan(100);
    },
  );

  it("is the same for views that place and size things at random", () => {
    const model = modelOf([{ filename: "main.hcl", content: BOARD }]);
    fc.assert(
      fc.property(views, (view) => {
        expectSameView(view, model);
      }),
      { numRuns: 300, seed: 1 },
    );
  });
});
