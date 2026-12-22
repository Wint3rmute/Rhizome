import { describe, expect, it } from "vitest";
import type {
  FlowDefinition,
  FlowStep,
} from "../../../../../rhizome_wasm_wrapper";
import {
  addStepAfter,
  clearHighlights,
  createFlow,
  deleteStep,
  duplicateStep,
  moveStep,
  newFlowLabel,
  newStepLabel,
  removeHighlight,
  renameFlow,
  slugify,
  toggleHighlight,
  uniqueLabel,
  updateStep,
} from "./flowEdit";

/** A step as the test writes it: texts left out are empty. */
function step(draft: Partial<FlowStep> & { label: string }): FlowStep {
  return { full_name: "", description: "", ...draft };
}

function flow(): FlowDefinition {
  return {
    label: "tour",
    full_name: "Tour",
    description: "",
    steps: [
      step({ label: "overview", full_name: "Overview", view: "mission" }),
      step({
        label: "control-link",
        full_name: "Control link",
        view: "mission",
        description: "The **command**.\n",
        highlight: {
          instances: [],
          connections: ["mission/drone-control"],
        },
      }),
      step({ label: "sensors", view: "flight-controller" }),
    ],
  };
}

/** A Flow with no texts of its own. */
function bareFlow(steps: FlowStep[]): FlowDefinition {
  return { label: "f", full_name: "", description: "", steps };
}

const labels = (f: FlowDefinition) => f.steps.map((s) => s.label);

describe("labels", () => {
  it("slugifies titles", () => {
    expect(slugify("The MCU reads the IMU!")).toBe("the-mcu-reads-the-imu");
    expect(slugify("  Café — déjà vu ")).toBe("cafe-deja-vu");
    expect(slugify("***")).toBe("");
  });

  it("makes a label unique", () => {
    expect(uniqueLabel("a", ["b"])).toBe("a");
    expect(uniqueLabel("a", ["a", "a-2"])).toBe("a-3");
  });

  it("names a new step from its title, else by position", () => {
    expect(newStepLabel(flow(), "Overview", 3)).toBe("overview-2");
    expect(newStepLabel(flow(), "", 3)).toBe("step-4");
  });

  it("names a new Flow from its name", () => {
    expect(newFlowLabel("Signal check", ["signal-check"])).toBe(
      "signal-check-2",
    );
    expect(newFlowLabel("!!", [])).toBe("flow");
  });

  it("creates a Flow with one step on the first view", () => {
    expect(createFlow(" Signal check ", "mission", [])).toEqual({
      label: "signal-check",
      full_name: "Signal check",
      description: "",
      steps: [step({ label: "step-1", view: "mission" })],
    });
  });
});

describe("step edits", () => {
  it("adds a bare step after the current one on the same view", () => {
    const { flow: next, index } = addStepAfter(flow(), 1);
    expect(index).toBe(2);
    expect(next.steps[2]).toEqual(step({ label: "step-3", view: "mission" }));
    expect(labels(next)).toEqual([
      "overview",
      "control-link",
      "step-3",
      "sensors",
    ]);
  });

  it("adds the first step of an empty Flow", () => {
    const { flow: next, index } = addStepAfter(bareFlow([]), 0);
    expect(index).toBe(0);
    expect(next.steps).toEqual([step({ label: "step-1" })]);
  });

  it("duplicates a step under a fresh label, with its own highlights", () => {
    const original = flow();
    const { flow: next, index } = duplicateStep(original, 1);
    expect(index).toBe(2);
    const copy = next.steps[2];
    expect(copy?.label).toBe("control-link-2");
    expect(copy?.description).toBe("The **command**.\n");
    expect(copy?.highlight?.connections).toEqual(["mission/drone-control"]);
    expect(copy?.highlight).not.toBe(original.steps[1]?.highlight);
  });

  it("deletes a step and selects the one taking its place", () => {
    expect(deleteStep(flow(), 2).index).toBe(1);
    const { flow: next, index } = deleteStep(flow(), 0);
    expect(index).toBe(0);
    expect(labels(next)).toEqual(["control-link", "sensors"]);
    expect(deleteStep(bareFlow([step({ label: "a" })]), 0).index).toBe(
      undefined,
    );
  });

  it("moves a step, keeping its label", () => {
    const { flow: next, index } = moveStep(flow(), 2, 0);
    expect(index).toBe(0);
    expect(labels(next)).toEqual(["sensors", "overview", "control-link"]);
    expect(moveStep(flow(), 0, 99).index).toBe(2);
  });

  it("edits texts and the view, never the label", () => {
    const next = updateStep(flow(), 0, {
      full_name: "Renamed",
      view: "quadcopter",
      description: "Text",
    });
    expect(next.steps[0]).toEqual({
      label: "overview",
      full_name: "Renamed",
      view: "quadcopter",
      description: "Text",
    });
    expect(next.steps[1]).toEqual(flow().steps[1]);
    const cleared = updateStep(flow(), 1, { description: "" });
    expect(cleared.steps[1]?.description).toBe("");
  });

  it("renames the Flow's display name only", () => {
    expect(renameFlow(flow(), " New ")).toMatchObject({
      label: "tour",
      full_name: "New",
    });
    expect(renameFlow(flow(), "")).toHaveProperty("full_name", "");
  });

  it("does not touch the Flow it was given", () => {
    const original = flow();
    const copy = structuredClone(original);
    addStepAfter(original, 0);
    duplicateStep(original, 1);
    toggleHighlight(original, 1, "instance", "mission/drone");
    updateStep(original, 1, { full_name: "x" });
    expect(original).toEqual(copy);
  });
});

describe("highlights", () => {
  it("toggles an instance on and off", () => {
    const on = toggleHighlight(flow(), 0, "instance", "mission/drone");
    expect(on.steps[0]?.highlight).toEqual({
      instances: ["mission/drone"],
      connections: [],
    });
    const off = toggleHighlight(on, 0, "instance", "mission/drone");
    expect(off.steps[0]).not.toHaveProperty("highlight");
  });

  it("toggles a connection next to the ones already there", () => {
    const next = toggleHighlight(flow(), 1, "connection", "mission/other");
    expect(next.steps[1]?.highlight?.connections).toEqual([
      "mission/drone-control",
      "mission/other",
    ]);
  });

  it("removes a broken reference and clears everything", () => {
    expect(
      removeHighlight(flow(), 1, "connection", "mission/drone-control")
        .steps[1],
    ).not.toHaveProperty("highlight");
    expect(clearHighlights(flow(), 1).steps[1]).not.toHaveProperty("highlight");
  });
});
