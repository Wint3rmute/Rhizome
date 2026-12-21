import { beforeAll, describe, expect, it } from "vitest";
import { ProjectModel } from "./ProjectModel.svelte";
import { createProjectWithFiles, projectStore } from "./ProjectState.svelte";
import { initWasmForTests } from "./testing/wasmInit";
import { openProjectFs } from "./vfs/fs";

beforeAll(initWasmForTests);

const FLOW = `flow {
  full_name   = "Drone mission signal check"
  description = "Follow control, sensor and video links across the drone systems."

  step "overview" {
    full_name   = "Drone and ground station"
    view        = "mission"
    description = "The mission system contains the drone and its operator's ground station."
  }

  step "sensor-input" {
    full_name   = "The MCU reads the sensors"
    view        = "flight-controller"
    description = <<-MD
      The MCU reads the **IMU** over SPI.
      It reads the **barometer** over I2C.
    MD

    highlight {
      instances   = [
        "quadcopter/drone/flight-controller/mcu",
        "quadcopter/drone/flight-controller/barometer",
      ]
      connections = ["quadcopter/drone/flight-controller/spi-imu"]
    }
  }
}
`;

const REORDERED_FLOW = `flow {
  step "sensor-input" {
    view = "flight-controller"
    highlight {
      connections = ["quadcopter/drone/flight-controller/spi-imu"]
    }
  }

  step "overview" {
    view = "mission"
  }
}
`;

describe("ProjectModel flows", () => {
  it("loads flows from browser project storage and keeps them across reload/reopen", async () => {
    const project = await createProjectWithFiles(
      `flow-load-${String(Date.now())}-${String(Math.random())}`,
      [
        { path: "main.hcl", content: 'system "mission" {}\n' },
        { path: "flows/mission-signal-check.hcl", content: FLOW },
      ],
    );

    const model = new ProjectModel();
    await model.open(project.id);
    expect(model.ready).toBe(true);
    // The Flow's views do not exist in this project (E025); the model is fine.
    expect(model.errors.map((d) => [d.code, d.file])).toEqual([
      ["E025", "flows/mission-signal-check.hcl"],
      ["E025", "flows/mission-signal-check.hcl"],
    ]);
    expect(model.flows).toHaveLength(1);
    expect(model.flows[0]?.label).toBe("mission-signal-check");
    expect(model.flows[0]?.steps?.map((step) => step.label)).toEqual([
      "overview",
      "sensor-input",
    ]);
    expect(model.flows[0]?.steps?.[1]?.highlight?.instances).toEqual([
      "quadcopter/drone/flight-controller/mcu",
      "quadcopter/drone/flight-controller/barometer",
    ]);

    // Reloading re-reads the stored files; the flow survives unchanged.
    await model.reload();
    expect(model.flows[0]?.steps?.map((step) => step.label)).toEqual([
      "overview",
      "sensor-input",
    ]);

    // Editing the stored flow and reloading picks up the new step order.
    await openProjectFs(projectStore, project.id).writeFile(
      "flows/mission-signal-check.hcl",
      REORDERED_FLOW,
    );
    await model.reload();
    expect(model.flows[0]?.steps?.map((step) => step.label)).toEqual([
      "sensor-input",
      "overview",
    ]);
    expect(model.flows[0]?.steps?.[0]?.view).toBe("flight-controller");

    // A full reopen behaves like a page load: sources and flows come back.
    await model.open(null);
    expect(model.flows).toEqual([]);
    await model.open(project.id);
    expect(model.flows[0]?.steps?.map((step) => step.label)).toEqual([
      "sensor-input",
      "overview",
    ]);
    expect(model.flows[0]?.steps?.[0]?.highlight?.connections).toEqual([
      "quadcopter/drone/flight-controller/spi-imu",
    ]);
  });

  it("lists a Flow file that does not parse as broken, keeping the others", async () => {
    const project = await createProjectWithFiles(
      `broken-flow-${String(Date.now())}-${String(Math.random())}`,
      [
        { path: "main.hcl", content: 'system "mission" {}\n' },
        { path: "flows/good.hcl", content: REORDERED_FLOW },
        { path: "flows/broken.hcl", content: 'flow {\n  step "x" {\n' },
      ],
    );
    const model = new ProjectModel();
    await model.open(project.id);
    expect(model.flows.map((flow) => flow.label)).toEqual(["good"]);
    expect(model.brokenFlows).toEqual([
      { id: "broken", path: "flows/broken.hcl" },
    ]);
  });

  it("leaves projects without flows unchanged", async () => {
    const project = await createProjectWithFiles(
      `no-flows-${String(Date.now())}-${String(Math.random())}`,
      [{ path: "main.hcl", content: 'system "mission" {}\n' }],
    );
    const model = new ProjectModel();
    await model.open(project.id);
    expect(model.flows).toEqual([]);
    expect(model.errors).toEqual([]);
    expect(model.model).toBeDefined();
  });
});
