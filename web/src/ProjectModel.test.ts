import type { ScriptRun } from "rhizome";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { ProjectLock } from "./collab/projectLock.svelte";
import {
  MAX_VALIDATORS,
  ProjectModel,
  RELOAD_RETRY_MS,
  VALIDATE_DELAY_MS,
} from "./ProjectModel.svelte";
import { createProjectWithFiles, projectStore } from "./ProjectState.svelte";
import { initWasmForTests } from "./testing/wasmInit";
import { makeFakeFolderServer } from "./testing/fakeFolderServer";
import { openProjectFs } from "./vfs/fs";
import { ServerProjectStore } from "./vfs/serverStore";

const runInWorker = vi.hoisted(() =>
  vi.fn<typeof import("./scripts/runScript").runInWorker>(),
);
vi.mock("./scripts/runScript", () => ({ runInWorker }));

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
    expect(model.flows[0]?.steps.map((step) => step.label)).toEqual([
      "overview",
      "sensor-input",
    ]);
    expect(model.flows[0]?.steps[1]?.highlight?.instances).toEqual([
      "quadcopter/drone/flight-controller/mcu",
      "quadcopter/drone/flight-controller/barometer",
    ]);

    // Reloading re-reads the stored files; the flow survives unchanged.
    await model.reload();
    expect(model.flows[0]?.steps.map((step) => step.label)).toEqual([
      "overview",
      "sensor-input",
    ]);

    // Editing the stored flow and reloading picks up the new step order.
    await openProjectFs(projectStore, project.id).writeFile(
      "flows/mission-signal-check.hcl",
      REORDERED_FLOW,
    );
    await model.reload();
    expect(model.flows[0]?.steps.map((step) => step.label)).toEqual([
      "sensor-input",
      "overview",
    ]);
    expect(model.flows[0]?.steps[0]?.view).toBe("flight-controller");

    // A full reopen behaves like a page load: sources and flows come back.
    await model.open(null);
    expect(model.flows).toEqual([]);
    await model.open(project.id);
    expect(model.flows[0]?.steps.map((step) => step.label)).toEqual([
      "sensor-input",
      "overview",
    ]);
    expect(model.flows[0]?.steps[0]?.highlight?.connections).toEqual([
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

describe("ProjectModel following changes made elsewhere", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const ID = "local/drone";
  const named = (name: string) => `system "${name}" {}\n`;

  /** A model opened on `one`, and how others change the project. */
  async function opened() {
    const server = makeFakeFolderServer();
    server.seed("drone", { "main.hcl": named("one") });
    /** Requests held back until `release` runs them, newest last. */
    const held: (() => void)[] = [];
    const net = { hold: false, down: false };
    const store = new ServerProjectStore("http://rhizome-server", {
      fetch: async (input, init) => {
        if (net.down) throw new TypeError("offline");
        const answer = await server.fetch(input, init);
        if (net.hold) await new Promise<void>((resolve) => held.push(resolve));
        return answer;
      },
      headers: () => ({ "x-rhizome-tab": "tab-a" }),
    });
    const lock = new ProjectLock();
    lock.projectId = ID;
    const model = new ProjectModel(store, lock);
    await model.open(ID);
    lock.version = store.version(ID);
    await model.catchUp();
    const change = (name: string): void => {
      server.seed("drone", { "main.hcl": named(name) });
      lock.remoteChanges += 1;
    };
    const system = () => model.systems[0]?.label;
    return { server, held, net, store, lock, model, change, system };
  }

  it("reads the project again once per change, for every page", async () => {
    const { server, model, lock, change, system } = await opened();
    expect(system()).toBe("one");
    const before = server.calls.length;
    await model.catchUp();
    expect(server.calls).toHaveLength(before);

    const steps: string[] = [];
    model.addFollower({
      before: () => steps.push(`before ${String(lock.readonly)}`),
      after: () => {
        steps.push(`after ${String(system())}`);
      },
    });
    change("two");
    await Promise.all([model.catchUp(), model.catchUp()]);
    expect(system()).toBe("two");
    expect(steps).toEqual(["before true", "after two"]);
    expect(lock.readonly).toBe(false);
    // A page opened now has nothing to catch up with.
    const after = server.calls.length;
    await model.catchUp();
    expect(server.calls).toHaveLength(after);
  });

  it("notices a save between its first read and the first live state", async () => {
    const { server, store, lock } = await opened();
    server.seed("drone", { "main.hcl": named("two") });
    const other = new ProjectModel(store, lock);
    await other.open(ID); // from what the store read before
    expect(other.systems[0]?.label).toBe("one");
    lock.version = "another version";
    await other.catchUp();
    expect(other.systems[0]?.label).toBe("two");
  });

  it("waits while a page is busy", async () => {
    const { model, change, system } = await opened();
    let busy = true;
    const leave = model.addFollower({ busy: () => busy });
    change("two");
    await model.catchUp();
    expect(system()).toBe("one");
    busy = false;
    leave();
    await model.catchUp();
    expect(system()).toBe("two");
  });

  it("goes on when the project changes during the reload", async () => {
    const { model, change, system, held, net } = await opened();
    net.hold = true;
    change("two");
    const done = model.catchUp();
    await vi.waitFor(() => {
      expect(held).toHaveLength(1);
    });
    change("three");
    net.hold = false;
    held[0]?.();
    await done;
    expect(system()).toBe("three");
  });

  it("keeps the newest of two reloads that answer in reverse", async () => {
    const { server, store, model, system, held, net } = await opened();
    net.hold = true;
    server.seed("drone", { "main.hcl": named("two") });
    store.invalidate();
    const older = model.reload();
    await vi.waitFor(() => {
      expect(held).toHaveLength(1);
    });
    server.seed("drone", { "main.hcl": named("three") });
    store.invalidate();
    const newer = model.reload();
    await vi.waitFor(() => {
      expect(held).toHaveLength(2);
    });
    held[1]?.();
    await newer;
    expect(system()).toBe("three");
    held[0]?.();
    await older;
    expect(system()).toBe("three");
  });

  it("keeps the model through a failed reload and tries again", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { model, lock, change, system, net } = await opened();
    net.down = true;
    change("two");
    const done = model.catchUp();
    await vi.advanceTimersByTimeAsync(0);
    expect(system()).toBe("one");
    expect(lock.readonly).toBe(true);
    net.down = false;
    // No further save has to happen for it to recover.
    await vi.advanceTimersByTimeAsync(RELOAD_RETRY_MS);
    await done;
    expect(system()).toBe("two");
    expect(lock.readonly).toBe(false);
  });

  it("tries again when unsaved edits could not be merged with a change", async () => {
    vi.useFakeTimers();
    const { server, store, model, lock, system, net } = await opened();
    server.projects.get("drone")?.files.set("notes.md", "n");
    const fs = openProjectFs(store, ID);
    net.down = true;
    const draft = named("mine");
    await expect(fs.writeFile("main.hcl", draft)).rejects.toThrow(TypeError);
    await model.reload();
    expect(system()).toBe("mine");

    // Someone else's save, heard of while the server cannot be asked.
    server.projects.get("drone")?.files.set("flows/tour.hcl", FLOW);
    const drone = server.projects.get("drone");
    if (drone) drone.version += 1;
    lock.remoteChanges += 1;
    const after = vi.fn();
    model.addFollower({ after });
    const done = model.catchUp();
    await vi.advanceTimersByTimeAsync(RELOAD_RETRY_MS);
    expect(system()).toBe("mine");
    expect(model.flows).toEqual([]);
    expect(lock.readonly).toBe(true);

    net.down = false;
    await vi.advanceTimersByTimeAsync(RELOAD_RETRY_MS * 2);
    await done;
    expect(model.flows.map((flow) => flow.label)).toEqual(["tour"]);
    expect(system()).toBe("mine");
    expect(lock.readonly).toBe(false);
    expect(after).toHaveBeenCalledOnce();
    // And the edit is saved with the next one.
    await fs.writeFile("notes.md", "n2");
    expect(server.projects.get("drone")?.files.get("main.hcl")).toBe(draft);
  });
});

describe("ProjectModel validators", () => {
  const MODEL = 'component "motor" {\n  full_name = "Motor"\n}\n';
  const failed = (element: string): ScriptRun => ({
    passed: false,
    problems: [
      { level: "error", message: "no", element, file: "main.hcl", line: 1 },
    ],
    log: [],
    files: [],
  });
  const found = (model: ProjectModel): string[] =>
    model.warnings.filter((d) => d.code === "W028").map((d) => d.message);

  async function open(files: Record<string, string>): Promise<ProjectModel> {
    const project = await createProjectWithFiles(
      `validators-${String(Math.random())}`,
      Object.entries(files).map(([path, content]) => ({ path, content })),
    );
    const model = new ProjectModel();
    await model.open(project.id);
    return model;
  }

  /** What `ProjectModelProvider`'s effect does, until the runs have ended. */
  async function validate(model: ProjectModel): Promise<() => void> {
    const stop = model.validate();
    await vi.advanceTimersByTimeAsync(VALIDATE_DELAY_MS);
    await vi.dynamicImportSettled();
    return () => stop?.();
  }

  beforeEach(() => {
    vi.useFakeTimers();
    runInWorker.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("adds what they find to the compiler's warnings", async () => {
    const model = await open({
      "main.hcl": MODEL,
      "scripts/validators/b.js": "b",
      "scripts/validators/a.js": "a",
      "scripts/validators/lib/shared.js": "shared",
      "scripts/check.js": "check",
    });
    const before = model.warnings.length;
    runInWorker.mockResolvedValue([failed("motor"), failed("motor")]);
    await validate(model);
    expect(runInWorker).toHaveBeenCalledOnce();
    const job = runInWorker.mock.calls[0]?.[0];
    expect(`local/${job?.name ?? ""}`).toBe(model.projectId);
    expect(job?.paths).toEqual([
      "scripts/validators/a.js",
      "scripts/validators/b.js",
    ]);
    expect(job?.sources.map(({ filename }) => filename).sort()).toEqual([
      "main.hcl",
      "scripts/check.js",
      "scripts/validators/a.js",
      "scripts/validators/b.js",
      "scripts/validators/lib/shared.js",
    ]);
    expect(found(model)).toEqual([
      "no (`scripts/validators/a.js`)",
      "no (`scripts/validators/b.js`)",
    ]);
    expect(model.warnings).toHaveLength(before + 2);
    expect(model.errors).toEqual([]);
  });

  it("says which ones did not run", async () => {
    const paths = Array.from(
      { length: MAX_VALIDATORS + 1 },
      (_, index) => `scripts/validators/${String(1000 + index)}.js`,
    );
    const model = await open({
      "main.hcl": MODEL,
      ...Object.fromEntries(paths.map((path) => [path, "code"])),
    });
    // The time is up after the first two.
    runInWorker.mockResolvedValue([failed("motor"), failed("motor")]);
    await validate(model);
    expect(runInWorker.mock.calls[0]?.[0].paths).toEqual(paths.slice(0, -1));
    expect(found(model)).toEqual([
      "no (`scripts/validators/1000.js`)",
      "no (`scripts/validators/1001.js`)",
      "this validator and 98 more did not run: a project can have 100 validators, which share 30 seconds",
    ]);
  });

  it("waits until nothing changes, and drops a run that is out of date", async () => {
    const model = await open({
      "main.hcl": MODEL,
      "scripts/validators/a.js": "a",
    });
    const stopEarly = model.validate();
    await vi.advanceTimersByTimeAsync(VALIDATE_DELAY_MS / 2);
    stopEarly?.();
    await vi.advanceTimersByTimeAsync(VALIDATE_DELAY_MS);
    expect(runInWorker).not.toHaveBeenCalled();

    let finish: (runs: ScriptRun[]) => void = () => undefined;
    runInWorker.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const stop = await validate(model);
    model.setDraft("scripts/validators/a.js", "edited");
    stop();
    finish([failed("motor")]);
    await vi.advanceTimersByTimeAsync(0);
    expect(found(model)).toEqual([]);
    expect(runInWorker.mock.calls[0]?.[1].aborted).toBe(true);

    runInWorker.mockResolvedValue([failed("motor")]);
    await validate(model);
    expect(runInWorker.mock.calls[1]?.[0].sources).toContainEqual({
      filename: "scripts/validators/a.js",
      content: "edited",
    });
    expect(found(model)).toHaveLength(1);
  });

  it("runs none on a model with errors, but some next to a broken view", async () => {
    const model = await open({
      "main.hcl": MODEL,
      "views/broken.hcl": 'view "broken" {\n  system = "missing"\n}\n',
      "scripts/validators/a.js": "a",
    });
    expect(model.errors).not.toEqual([]);
    runInWorker.mockResolvedValue([failed("motor")]);
    await validate(model);
    expect(found(model)).toHaveLength(1);

    model.setDraft("main.hcl", 'component "motor" {');
    await validate(model);
    expect(runInWorker).toHaveBeenCalledOnce();
    expect(found(model)).toEqual([]);
  });

  it("runs none in a project without a main.hcl", async () => {
    const model = await open({ "scripts/validators/a.js": "a" });
    await validate(model);
    expect(runInWorker).not.toHaveBeenCalled();
  });
});

describe("ProjectModel drafts", () => {
  const texts = (model: ProjectModel): Record<string, string> =>
    Object.fromEntries(
      [...model.sources, ...model.scripts].map((s) => [s.filename, s.content]),
    );

  async function open(files: Record<string, string>): Promise<ProjectModel> {
    const project = await createProjectWithFiles(
      `drafts-${String(Math.random())}`,
      Object.entries(files).map(([path, content]) => ({ path, content })),
    );
    const model = new ProjectModel();
    await model.open(project.id);
    return model;
  }

  it("stand in for the file until they are saved and read back", async () => {
    const model = await open({ "main.hcl": "stored" });
    model.setDraft("main.hcl", "typed");
    await model.reload();
    expect(texts(model)).toEqual({ "main.hcl": "typed" });

    await model.fs?.writeFile("main.hcl", "typed");
    model.draftSaved("main.hcl", "typed");
    expect(texts(model)).toEqual({ "main.hcl": "typed" });
    // Another page changes the file.
    await model.fs?.writeFile("main.hcl", "changed in Modeling");
    await model.reload();
    expect(texts(model)).toEqual({ "main.hcl": "changed in Modeling" });
  });

  it("stay when they were edited again since they were saved", async () => {
    const model = await open({ "main.hcl": "stored" });
    model.setDraft("main.hcl", "typed");
    model.setDraft("main.hcl", "typed more");
    model.draftSaved("main.hcl", "typed");
    await model.reload();
    expect(texts(model)).toEqual({ "main.hcl": "typed more" });

    model.draftSaved("main.hcl", "typed more");
    const reading = model.reload();
    model.setDraft("main.hcl", "typed even more");
    await reading;
    expect(texts(model)).toEqual({ "main.hcl": "typed even more" });
  });

  it("go with their file, or the folder it is in", async () => {
    const files = {
      "main.hcl": "stored",
      "scripts/validators/a.js": "stored",
      "scripts/validators.js": "stored",
    };
    const model = await open(files);
    for (const path of Object.keys(files)) model.setDraft(path, "typed");
    model.clearDraft("scripts/validators");
    expect(texts(model)).toEqual({
      "main.hcl": "typed",
      "scripts/validators/a.js": "stored",
      "scripts/validators.js": "typed",
    });
    model.clearDraft("main.hcl");
    expect(texts(model)["main.hcl"]).toBe("stored");
  });
});
