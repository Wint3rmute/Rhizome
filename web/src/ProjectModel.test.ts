import { beforeAll, describe, expect, it } from "vitest";
import { ProjectModel } from "./ProjectModel.svelte";
import { get_example_projects } from "./rhizome_wasm_wrapper";
import { initWasmForTests } from "./testing/wasmInit";
import { openProjectFs } from "./vfs/fs";
import { LocalStorageProjectStore, type StorageLike } from "./vfs/vfsStore";

beforeAll(initWasmForTests);

const STORAGE_KEY = "rhizome:flow-model-test";
const FLOW_PATH = "flows/mission-signal-check.hcl";
const STEP_LABELS = [
  "overview",
  "control-link",
  "receiver-control",
  "motor-output",
  "sensor-input",
  "video-output",
];

function memoryStorage(): StorageLike {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
}

async function seedDrone(store: LocalStorageProjectStore) {
  const drone = get_example_projects().find(
    (example) => example.id === "drone",
  );
  if (!drone) throw new Error("drone example is missing");
  const project = await store.createProject("drone");
  const fs = openProjectFs(store, project.id);
  await fs.writeFiles(drone.files);
  return { project, fs };
}

describe("ProjectModel Flow loading", () => {
  it("loads the drone Flow and preserves it across browser-store reloads", async () => {
    const storage = memoryStorage();
    const firstStore = new LocalStorageProjectStore(storage, STORAGE_KEY);
    const { project, fs } = await seedDrone(firstStore);
    const firstModel = new ProjectModel(firstStore);

    await firstModel.open(project.id);

    expect(firstModel.ready).toBe(true);
    expect(firstModel.flows.map((flow) => flow.label)).toEqual([
      "mission-signal-check",
    ]);
    expect(firstModel.flows[0]?.steps.map((step) => step.label)).toEqual(
      STEP_LABELS,
    );
    expect(firstModel.flows[0]?.steps[4]?.highlight?.connections).toEqual([
      "quadcopter/drone/flight-controller/spi-imu",
      "quadcopter/drone/flight-controller/i2c-baro",
    ]);

    const original = await fs.readFile(FLOW_PATH);
    expect(await fs.readFile(FLOW_PATH)).toBe(original);

    // A fresh store and model over the same storage simulate a page reload.
    const secondStore = new LocalStorageProjectStore(storage, STORAGE_KEY);
    const secondModel = new ProjectModel(secondStore);
    await secondModel.open(project.id);
    expect(secondModel.flows).toEqual(firstModel.flows);

    const secondFs = openProjectFs(secondStore, project.id);
    const updated = original.replace(
      'full_name   = "Drone mission signal check"',
      'full_name   = "Updated mission check"',
    );
    expect(updated).not.toBe(original);
    await secondFs.writeFile(FLOW_PATH, updated);
    await secondModel.reload();

    expect(secondModel.flows[0]?.full_name).toBe("Updated mission check");
    expect(secondModel.flows[0]?.steps.map((step) => step.label)).toEqual(
      STEP_LABELS,
    );
    expect(await secondFs.readFile(FLOW_PATH)).toBe(updated);

    const thirdModel = new ProjectModel(
      new LocalStorageProjectStore(storage, STORAGE_KEY),
    );
    await thirdModel.open(project.id);
    expect(thirdModel.flows).toEqual(secondModel.flows);
  });

  it("returns no Flows for existing projects and isolates malformed Flow files", async () => {
    const store = new LocalStorageProjectStore(memoryStorage(), STORAGE_KEY);
    const plain = await store.createProject("plain");
    const plainFs = openProjectFs(store, plain.id);
    await plainFs.writeFiles([
      { path: "main.hcl", content: 'system "main" {}' },
      { path: "views/overview.hcl", content: 'view "overview" {}' },
    ]);
    const plainModel = new ProjectModel(store);
    await plainModel.open(plain.id);

    expect(plainModel.flows).toEqual([]);
    expect(
      plainModel.sources.map((source) => source.filename).toSorted(),
    ).toEqual(["main.hcl", "views/overview.hcl"]);

    const mixed = await store.createProject("mixed");
    const mixedFs = openProjectFs(store, mixed.id);
    await mixedFs.writeFiles([
      { path: "main.hcl", content: 'system "main" {}' },
      {
        path: "flows/good.hcl",
        content:
          'flow "good" {\n  step "one" {\n    view = "overview"\n  }\n}\n',
      },
      {
        path: "flows/broken.hcl",
        content: 'flow "broken" {\n  unknown = true\n}\n',
      },
    ]);
    const mixedModel = new ProjectModel(store);
    await mixedModel.open(mixed.id);

    expect(mixedModel.flows.map((flow) => flow.label)).toEqual(["good"]);
    expect(mixedModel.model).toBeDefined();
  });
});
