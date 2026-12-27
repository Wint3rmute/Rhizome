// `rhizome render` draws views in Rust (`crates/rhizome-render`). Until that
// crate draws for the web app too, this keeps both in step: what a view shows,
// and where every box, line and text goes, must come out the same from Rust
// and from the TypeScript in this folder.
import fc from "fast-check";
import init, { type ModelJS } from "rhizome";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import {
  compile_system,
  get_example_projects,
  parse_views,
  type ViewDefinition,
} from "../../../../../rhizome_wasm_wrapper";
import { isProjectSource, isViewSource } from "../../../../../vfs/compile";
import {
  buildFlowScene,
  flowModelOf,
  flowViewOf,
  resolveStep,
} from "../flows/playback";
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
} from "./geometry";
import { viewsToLayout } from "./persistence";
import {
  boxesByIndex,
  type DiagramEdge,
  type DiagramNode,
  type DiagramNote,
  layoutSceneEdges,
  layoutScenePorts,
  portEdgeSummary,
} from "./scene";
import { monoWidth } from "./tag";

/** What Rust and TypeScript are compared by. */
interface Drawn {
  scene: { nodes: unknown[]; edges: unknown[]; notes: unknown[] };
  drawing: {
    nodes: { label: unknown; ports: { label: string }[] }[];
    edges: { path: string; heads: string[]; name: unknown }[];
    notes: { lines: unknown[]; bounds: unknown }[];
  };
}

/** The numbers and letters of an SVG path or point list. */
function parts(text: string): (string | number)[] {
  return text
    .split(/[ ,]+/)
    .map((part) => (/\d/.test(part) ? Number(part) : part));
}

/** `drawn` with lists for paths and with ports in the order of their names. */
function comparable({ scene, drawing }: Drawn): unknown {
  return {
    scene,
    drawing: {
      nodes: drawing.nodes.map(({ label, ports }) => ({
        label,
        ports: ports.toSorted((a, b) => (a.label < b.label ? -1 : 1)),
      })),
      edges: drawing.edges.map(({ path, heads, name }) => ({
        path: parts(path),
        heads: heads.map(parts),
        name,
      })),
      notes: drawing.notes,
    },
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

function arrowOf(edge: DiagramEdge) {
  if (edge.noArrow === true) return "none";
  if (edge.doubleArrow === true) return "both";
  return edge.reverseArrow === true ? "backward" : "forward";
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

function noteOf({ id, text, x, y, scale }: DiagramNote) {
  return { id, text, x, y, scale };
}

/** What the TypeScript in this folder draws. */
function drawnHere(view: ViewDefinition, model: ModelJS): Drawn {
  const flowModel = flowModelOf(model);
  const flowView = flowViewOf(viewsToLayout([view]), model);
  const step = { label: "", full_name: "", description: "" };
  const { scene } = buildFlowScene(
    resolveStep(step, flowModel, flowView),
    flowModel,
    flowView,
  );
  const { perNode, anchors } = layoutScenePorts(scene.nodes);
  const edges = layoutSceneEdges(
    scene.edges,
    boxesByIndex(scene.nodes),
    anchors,
  );
  const inUse = portEdgeSummary(edges.map(({ conn }) => conn));
  return {
    scene: {
      nodes: scene.nodes.map(
        ({ id, index, label, box, icon, color, border, font, ports }) => ({
          ...{ id, index, label, box, icon, color, border, font },
          ports: ports.map(({ label, role, spot, visible = false }) => ({
            ...{ label, role, spot, visible },
          })),
        }),
      ),
      edges: scene.edges.map((edge) => {
        const { id, label, from, to, fromPort, toPort } = edge;
        return { id, label, from, to, fromPort, toPort, arrow: arrowOf(edge) };
      }),
      notes: scene.notes.map(noteOf),
    },
    drawing: {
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
      edges: edges.map(({ path, heads, name }) => ({ path, heads, name })),
      notes: scene.notes.map((note) => ({
        lines: annotationSvgLines(note.text).map(lineOf),
        bounds: annotationBounds(note),
      })),
    },
  };
}

function expectSame(view: ViewDefinition, model: ModelJS): void {
  const rust = comparable(model.draw_view(view) as Drawn);
  expect(rust).toEqual(near(comparable(drawnHere(view, model))));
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
const nodes = COMPONENTS.map((name) =>
  fc.option(
    fc.record(
      {
        component: fc.constant(`board/${name}`),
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
    ),
    { freq: 3 },
  ),
);
const views: fc.Arbitrary<ViewDefinition> = fc.record({
  label: fc.constant("random"),
  system: fc.constant("board"),
  nodes: fc
    .tuple(...nodes)
    .map((placed) => placed.filter((node) => node !== null)),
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
    for (const { files } of get_example_projects()) {
      const model = modelOf(
        files
          .filter(({ path }) => isProjectSource(path))
          .map(({ path, content }) => ({ filename: path, content })),
      );
      for (const { content } of files.filter((f) => isViewSource(f.path))) {
        for (const view of parse_views(content)) {
          expectSame(view, model);
          count += 1;
        }
      }
    }
    expect(count).toBeGreaterThan(20);
  });

  it("is the same for views that place and size things at random", () => {
    const model = modelOf([{ filename: "main.hcl", content: BOARD }]);
    fc.assert(
      fc.property(views, (view) => {
        expectSame(view, model);
      }),
      { numRuns: 300, seed: 1 },
    );
  });
});
