import init from "rhizome";
import * as nodeFs from "node:fs/promises";
import * as path from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openProjectFs, type ProjectFs } from "../../../../../vfs/fs";
import { InMemoryProjectStore } from "../../../../../vfs/vfsStore";
import {
  componentDeleteTargets,
  flowStepDetails,
  flowStepsUsing,
  renameViewInFlows,
} from "./flowRefs";

beforeAll(async () => {
  const wasmPath = path.resolve(
    __dirname,
    "../../../../../../../crates/rhizome-wasm/pkg/rhizome_wasm_bg.wasm",
  );
  await init({ module_or_path: await nodeFs.readFile(wasmPath) });
});

const FLOW = `flow "tour" {
  full_name = "Home tour"

  # Start with the whole system.
  step "start" {
    view = "home"
  }

  step "link" {
    full_name = "The link"
    view      = "detail"

    highlight {
      instances   = ["home/a/inner"]
      connections = ["home/ab"]
    }
  }
}
`;

let fs: ProjectFs;

beforeEach(async () => {
  const store = new InMemoryProjectStore();
  const project = await store.createProject("p");
  fs = openProjectFs(store, project.id);
  await fs.mkdir("flows/nested", { recursive: true });
  await fs.writeFile("flows/tour.hcl", FLOW);
  await fs.writeFile("flows/broken.hcl", "flow {");
  // Not a Flow: nested files are not read.
  await fs.writeFile("flows/nested/other.hcl", FLOW);
});

describe("flowStepsUsing", () => {
  it("lists the steps that open a view or highlight a target", async () => {
    const byView = await flowStepsUsing(fs, [{ kind: "view", name: "home" }]);
    expect(byView).toEqual([
      expect.objectContaining({
        file: "flows/tour.hcl",
        flow_name: "Home tour",
        step: "start",
        step_title: "start",
      }),
    ]);
    const byConnection = await flowStepsUsing(fs, [
      { kind: "connection", name: "home/ab" },
    ]);
    expect(byConnection.map((s) => s.step_title)).toEqual(["The link"]);
    expect(await flowStepsUsing(fs, [])).toEqual([]);
  });

  it("formats the steps for a confirm dialog", async () => {
    const steps = await flowStepsUsing(fs, [
      { kind: "component", name: "home/a" },
    ]);
    expect(flowStepDetails(steps, "it")?.items).toEqual([
      "Home tour: The link",
    ]);
    expect(flowStepDetails([], "it")).toBeUndefined();
  });
});

describe("componentDeleteTargets", () => {
  it("covers the subtree and the connections with an end in it", () => {
    const keys = ["home/a", "home/a/inner", "home/b", "home/c"];
    const connections = [
      { scopePath: "home", label: "ab", from: 1, to: 2 },
      { scopePath: "home", label: "bc", from: 2, to: 3 },
    ];
    expect(componentDeleteTargets("home/a", keys, connections)).toEqual([
      { kind: "component", name: "home/a" },
      { kind: "connection", name: "home/ab" },
    ]);
  });
});

describe("renameViewInFlows", () => {
  it("rewrites the steps that open the view, keeping comments", async () => {
    const changes = await renameViewInFlows(fs, "home", "house");
    const after = FLOW.replace('view = "home"', 'view = "house"');
    expect(changes).toEqual([{ path: "flows/tour.hcl", before: FLOW, after }]);
    expect(await fs.readFile("flows/tour.hcl")).toBe(after);
    expect(await fs.readFile("flows/broken.hcl")).toBe("flow {");
    expect(await renameViewInFlows(fs, "nope", "x")).toEqual([]);
  });
});
