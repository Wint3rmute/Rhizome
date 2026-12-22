// "Does this view show that highlight?" is answered twice: by the compiler
// (`flow/validate.rs`, W027) and by the player (`playback.ts`). Every view is
// asked about everything in its system, and both must give the same answer.
import init from "rhizome";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import {
  compile_system,
  get_example_projects,
} from "../../../../../rhizome_wasm_wrapper";
import { isProjectSource, type Source } from "../../../../../vfs/compile";
import {
  flowModelOf,
  flowViewOf,
  missingTargets,
  resolveStep,
  viewLayoutsOf,
} from "./playback";

beforeAll(async () => {
  const wasmPath = path.resolve(
    __dirname,
    "../../../../../../../crates/rhizome-wasm/pkg/rhizome_wasm_bg.wasm",
  );
  await init({ module_or_path: await fs.readFile(wasmPath) });
});

/** By view label, the refs the view does not show, sorted. */
type NotShown = Record<string, string[]>;

/**
 * Asks both sides about every instance and connection of each view's system,
 * through one Flow with a step per view that highlights all of them.
 */
function notShown(sources: Source[]): {
  core: NotShown;
  player: NotShown;
  asked: number;
} {
  const project = sources.filter((s) => !s.filename.startsWith("flows/"));
  const model = compile_system(project).model();
  const flowModel = flowModelOf(model);
  const steps = [...viewLayoutsOf(project)].map(([view, layout]) => {
    const within = (ref: string) => ref.startsWith(`${layout.system ?? ""}/`);
    return {
      label: view,
      full_name: "",
      view,
      description: "Everything.",
      highlight: {
        instances: flowModel.keys.filter(within),
        connections: flowModel.connections.map((c) => c.address).filter(within),
      },
    };
  });

  const flow = `flow {\n${steps
    .map(
      (step) =>
        `step ${JSON.stringify(step.label)} {\n` +
        `view = ${JSON.stringify(step.view)}\n` +
        `description = ${JSON.stringify(step.description)}\n` +
        `highlight {\n` +
        `instances = ${JSON.stringify(step.highlight.instances)}\n` +
        `connections = ${JSON.stringify(step.highlight.connections)}\n` +
        `}\n}\n`,
    )
    .join("")}}\n`;
  const diagnostics = compile_system([
    ...project,
    { filename: "flows/everything.hcl", content: flow },
  ]).diagnostics();
  const flowDiagnostics = diagnostics.filter((d) =>
    d.file?.startsWith("flows/"),
  );
  // Everything asked about exists (no E026), so W027 is the whole answer.
  expect([...new Set(flowDiagnostics.map((d) => d.code))]).toEqual(["W027"]);

  const core: NotShown = {};
  const player: NotShown = {};
  let asked = 0;
  for (const step of steps) {
    const layout = viewLayoutsOf(project).get(step.view);
    if (!layout) throw new Error(`no view ${step.view}`);
    const resolved = resolveStep(step, flowModel, flowViewOf(layout, model));
    player[step.view] = missingTargets(resolved)
      .map((target) => target.ref)
      .sort();
    core[step.view] = flowDiagnostics
      .filter((d) => d.message.includes(`step \`${step.label}\``))
      .map((d) => /highlights the \w+ `([^`]+)`/.exec(d.message)?.[1] ?? "")
      .sort();
    asked +=
      step.highlight.instances.length + step.highlight.connections.length;
  }
  return { core, player, asked };
}

// `svc` is a composite behind a delegating port; `client` calls both that port
// and, past it, the implementation inside.
const MODEL = `component "box" {
  leaf = true
  port "api" {}
  port "db" {}
}
component "svc" {
  port "api" { external = true }
  instance "impl" { source = "box" }
  instance "cache" { source = "box" }
  connection "delegation" {
    from = "./api"
    to   = "impl/api"
  }
  connection "lookup" {
    from = "impl/db"
    to   = "cache/api"
  }
}
system "s" {
  instance "client" { source = "box" }
  instance "svc" { source = "svc" }
  connection "call" {
    from = "client/api"
    to   = "svc/api"
  }
  connection "bypass" {
    from = "client/api"
    to   = "svc/impl/api"
  }
}
`;

/** A view of `s` placing `nodes` and hiding the connections in `hidden`. */
function view(label: string, nodes: string[], hidden: string[] = []): Source {
  const placed = nodes.map(
    (key, i) => `node "${key}" {\nx = ${String(i * 200)}\ny = 0\n}\n`,
  );
  const links = hidden.map(
    (name) => `connection "${name}" { hidden = true }\n`,
  );
  return {
    filename: `views/${label}.hcl`,
    content: `view "${label}" {\nsystem = "s"\n${placed.join("")}${links.join("")}}\n`,
  };
}

const ALL = ["s/client", "s/svc", "s/svc/impl", "s/svc/cache"];

describe("W027 and the player", () => {
  it("agree on every view of the drone example", () => {
    const drone = get_example_projects().find((e) => e.id === "drone");
    const sources = (drone?.files ?? [])
      .filter((file) => isProjectSource(file.path))
      .map((file) => ({ filename: file.path, content: file.content }));
    const { core, player, asked } = notShown(sources);
    expect(player).toEqual(core);
    // The comparison is not of two empty answers, nor of all-hidden ones.
    const hidden = Object.values(player).flat().length;
    expect(hidden).toBeGreaterThan(0);
    expect(hidden).toBeLessThan(asked);
  });

  it("agree on projected, hidden and delegation connections", () => {
    const { core, player } = notShown([
      { filename: "main.hcl", content: MODEL },
      view("closed", ["s/client", "s/svc"]),
      view("open", ALL),
      view("half", ["s/client", "s/svc", "s/svc/impl"]),
      view("muted", ALL, ["bypass", "delegation"]),
      view("muted-closed", ["s/client", "s/svc"], ["bypass"]),
    ]);
    expect(player).toEqual(core);
    expect(player).toEqual({
      // `bypass` is projected onto `svc`; what is inside `svc` is not drawn.
      closed: ["s/svc/cache", "s/svc/delegation", "s/svc/impl", "s/svc/lookup"],
      open: [],
      // `lookup` would run from `impl` to its own parent: no route.
      half: ["s/svc/cache", "s/svc/lookup"],
      // A view hides connections by name, but never a delegation.
      muted: ["s/bypass"],
      "muted-closed": [
        "s/bypass",
        "s/svc/cache",
        "s/svc/delegation",
        "s/svc/impl",
        "s/svc/lookup",
      ],
    });
  });
});
