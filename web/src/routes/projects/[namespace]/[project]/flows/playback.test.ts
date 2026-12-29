import init, { type ModelJS } from "rhizome";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import {
  compile_system,
  get_example_projects,
  parse_flow,
  type FlowStep,
} from "../../../../../rhizome_wasm_wrapper";
import {
  buildFlowScene,
  flowModelOf,
  flowViewOf,
  isTargetShown,
  missingReason,
  missingTargets,
  resolveStep,
  stepIndexOf,
  viewFileOf,
  viewLayoutsOf,
} from "./playback";
import { isProjectSource } from "../../../../../vfs/compile";

let sources: { filename: string; content: string }[] = [];
let model: ModelJS | undefined;

beforeAll(async () => {
  const wasmPath = path.resolve(
    __dirname,
    "../../../../../../../crates/rhizome-wasm/pkg/rhizome_wasm_bg.wasm",
  );
  await init({ module_or_path: await fs.readFile(wasmPath) });
  const drone = get_example_projects().find((e) => e.id === "drone");
  sources = (drone?.files ?? [])
    .filter((file) => isProjectSource(file.path))
    .map((file) => ({ filename: file.path, content: file.content }));
  model = compile_system(sources).model();
});

/** A step as the test writes it: only what it is about. */
interface StepDraft {
  label: string;
  view?: string | undefined;
  highlight?: Partial<NonNullable<FlowStep["highlight"]>> | undefined;
}

function play(draft: StepDraft) {
  const step: FlowStep = { full_name: "", description: "", label: draft.label };
  if (draft.view !== undefined) step.view = draft.view;
  if (draft.highlight) {
    step.highlight = { instances: [], connections: [], ...draft.highlight };
  }
  const layout = viewLayoutsOf(sources).get(draft.view ?? "");
  if (!layout) throw new Error(`no view ${String(step.view)}`);
  const view = flowViewOf(layout, model);
  const flowModel = flowModelOf(model);
  const resolved = resolveStep(step, flowModel, view);
  return { resolved, ...buildFlowScene(resolved, flowModel, view) };
}

function droneFlow() {
  const file = sources.find((s) => s.filename.startsWith("flows/"));
  if (!file) throw new Error("no drone flow");
  return parse_flow(file.content, "mission-signal-check");
}

describe("Flow playback", () => {
  it("addresses connections by owner path and label", () => {
    const refs = flowModelOf(model).addresses;
    expect(refs).toContain("mission/drone-control");
    expect(refs).toContain("quadcopter/drone/flight-controller/spi-imu");
  });

  it("resolves every drone Flow highlight to a drawn target", () => {
    for (const step of droneFlow().steps) {
      const { resolved } = play(step);
      expect(missingTargets(resolved), step.label).toEqual([]);
    }
  });

  it("frames the whole view for a step without highlights", () => {
    const overview = droneFlow().steps[0];
    if (!overview) throw new Error("no first step");
    const { scene, focus } = play(overview);
    expect(focus).toBeNull();
    expect(scene.nodes.some((node) => node.selected)).toBe(false);
    expect(scene.edges.some((edge) => edge.selected)).toBe(false);
  });

  it("emphasizes a direct connection and leaves the rest as drawn", () => {
    const { resolved, scene, focus } = play({
      label: "control-link",
      view: "mission",
      highlight: { connections: ["mission/drone-control"] },
    });
    expect(resolved.connections).toEqual([
      { kind: "connection", ref: "mission/drone-control", status: "direct" },
    ]);
    const selected = scene.edges.filter((edge) => edge.selected);
    expect(selected.map((edge) => edge.label)).toEqual(["drone-control"]);
    // Nothing else is dimmed: the view is drawn as saved.
    expect(scene.edges.every((edge) => edge.opacity === undefined)).toBe(true);
    expect(scene.nodes.every((node) => node.opacity === undefined)).toBe(true);
    // The camera frames both ends of the route.
    for (const edge of selected) {
      for (const end of [edge.from, edge.to]) {
        const box = scene.nodes.find((node) => node.index === end)?.box;
        expect(box).toBeDefined();
        if (!box || !focus) throw new Error("no frame");
        expect(box.x).toBeGreaterThanOrEqual(focus.x);
        expect(box.x + box.width).toBeLessThanOrEqual(focus.x + focus.width);
      }
    }
  });

  it("highlights the projected route when the ends are not placed", () => {
    const { resolved, scene } = play({
      label: "projected",
      view: "mission-projected",
      highlight: { connections: ["mission/drone-control"] },
    });
    expect(resolved.connections[0]?.status).toBe("projected");
    const keys = flowModelOf(model).keys;
    const edges = scene.edges.filter((e) => e.selected);
    expect(edges.map((e) => e.label)).toEqual(["drone-control"]);
    const ends = edges.flatMap((e) => [keys[e.from], keys[e.to]]);
    expect(ends.sort()).toEqual(["mission/drone", "mission/ground-station"]);
  });

  it("names the connection behind every drawn route, projected ones too", () => {
    for (const view of ["mission", "mission-projected"]) {
      const { scene, edgeRefs } = play({ label: "x", view });
      const control = scene.edges.find((e) => e.label === "drone-control");
      expect(control, view).toBeDefined();
      expect(edgeRefs.get(control?.id ?? "")).toBe("mission/drone-control");
      expect(edgeRefs.size).toBe(scene.edges.length);
    }
  });

  it("gives a projected port the role of the port it stands for", () => {
    const { scene } = play({ label: "x", view: "mission-projected" });
    const ports = scene.nodes.flatMap((node) => node.ports);
    const projected = ports.filter((port) => port.label.includes("/"));
    expect(projected.map(({ label, role }) => [label, role])).toEqual([
      ["radio-rx/crsf", "provider"],
      ["transmitter/control-out", "provider"],
    ]);
  });

  it("spotlights highlighted instances instead of selecting them", () => {
    const { scene } = play({
      label: "sensor-input",
      view: "flight-controller",
      highlight: { instances: ["mission/drone/flight-controller/imu"] },
    });
    const keys = flowModelOf(model).keys;
    const lit = scene.nodes.filter((node) => node.spotlight === true);
    expect(lit.map((node) => keys[node.index])).toEqual([
      "mission/drone/flight-controller/imu",
    ]);
    expect(scene.nodes.some((node) => node.selected)).toBe(false);
  });

  it("reports missing and unplaced targets without blocking the rest", () => {
    const { resolved, scene } = play({
      label: "mixed",
      view: "mission-projected",
      highlight: {
        instances: [
          "mission/drone/radio-rx",
          "mission/no-such-thing",
          "quadcopter/drone",
        ],
        connections: ["mission/drone-control", "mission/no-such-link"],
      },
    });
    const missing = missingTargets(resolved);
    expect(missing.map((t) => [t.ref, t.status, missingReason(t)])).toEqual([
      ["mission/drone/radio-rx", "hidden", "is not placed in this view"],
      [
        "mission/no-such-thing",
        "missing",
        "does not exist in this view's system",
      ],
      ["quadcopter/drone", "missing", "does not exist in this view's system"],
      [
        "mission/no-such-link",
        "missing",
        "does not exist in this view's system",
      ],
    ]);
    // The resolvable target still draws.
    expect(resolved.connections.filter(isTargetShown)).toHaveLength(1);
    expect(scene.edges.filter((edge) => edge.selected)).toHaveLength(1);
  });

  it("shows the whole view when no target is shown", () => {
    const { scene, focus } = play({
      label: "lost",
      view: "mission",
      highlight: { connections: ["mission/gone"] },
    });
    expect(focus).toBeNull();
    expect(scene.edges.some((edge) => edge.selected)).toBe(false);
  });

  it("finds steps by label and opens the first step by default", () => {
    const flow = droneFlow();
    expect(stepIndexOf(flow, undefined)).toBe(0);
    expect(stepIndexOf(flow, "sensor-input")).toBe(4);
    expect(stepIndexOf(flow, "deleted-step")).toBeUndefined();
  });
});

// Two views of one name are an error (E027); until it is fixed the player
// still has to draw something.
describe("views that share a label", () => {
  const view = (path: string, node: string) => ({
    filename: path,
    content: `view "twin" {\n  system = "mission"\n  node "${node}" {\n    x = 0\n    y = 0\n  }\n}\n`,
  });
  const top = view("views/twin.hcl", "mission/drone");
  const nested = view("views/sub/twin.hcl", "mission/ground-station");

  it("leaves a step with whichever file is read last", () => {
    for (const [sources, winner] of [
      [[top, nested], "mission/ground-station"],
      [[nested, top], "mission/drone"],
    ] as const) {
      const layouts = viewLayoutsOf(sources);
      expect([...layouts.keys()]).toEqual(["twin"]);
      expect(layouts.get("twin")?.nodes?.map((node) => node.component)).toEqual(
        [winner],
      );
    }
  });

  it("links to the file of a view kept in a folder", () => {
    expect(viewFileOf([nested], "twin")).toBe("sub/twin.hcl");
    // A view that is gone keeps the link a top-level view would have.
    expect(viewFileOf([], "twin")).toBe("twin.hcl");
  });
});
