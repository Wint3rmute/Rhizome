import { beforeEach, describe, expect, it } from "vitest";
import { InMemoryProjectStore } from "./vfsStore";
import { openProjectFs, type ProjectFs } from "./fs";
import {
  isFlowSource,
  isProjectSource,
  isScriptModule,
  isScriptSource,
  readProjectSources,
} from "./compile";
import { populateProjectFiles } from "../ProjectState.svelte";

let store: InMemoryProjectStore;
let fs: ProjectFs;

beforeEach(async () => {
  store = new InMemoryProjectStore();
  const project = await store.createProject("p");
  fs = openProjectFs(store, project.id);
});

describe("readProjectSources", () => {
  it("reads main.hcl and views/ files with their path as filename", async () => {
    await fs.mkdir("views");
    await fs.writeFile("views/overview.hcl", 'view "overview" {}');
    await fs.writeFile("main.hcl", 'system "drone" {}');

    const sources = await readProjectSources(fs);
    expect(
      sources.toSorted((a, b) => a.filename.localeCompare(b.filename)),
    ).toEqual([
      { filename: "main.hcl", content: 'system "drone" {}' },
      { filename: "views/overview.hcl", content: 'view "overview" {}' },
    ]);
  });

  it("includes flows/ .hcl files in the project sources", async () => {
    await fs.mkdir("flows", { recursive: true });
    await fs.writeFile("flows/mission-signal-check.hcl", "flow {}");
    await fs.writeFile("main.hcl", 'system "drone" {}');

    const sources = await readProjectSources(fs);
    expect(
      sources.toSorted((a, b) => a.filename.localeCompare(b.filename)),
    ).toEqual([
      {
        filename: "flows/mission-signal-check.hcl",
        content: "flow {}",
      },
      { filename: "main.hcl", content: 'system "drone" {}' },
    ]);
  });

  it("ignores .hcl files that are not part of the project", async () => {
    await fs.mkdir("components");
    await fs.mkdir("nested/views", { recursive: true });
    await fs.mkdir("nested/flows", { recursive: true });
    await fs.writeFile("components/imu.hcl", 'component "imu" {}');
    await fs.writeFile("system.hcl", 'system "old" {}');
    await fs.writeFile("nested/main.hcl", 'system "nested" {}');
    await fs.writeFile("nested/views/v.hcl", 'view "v" {}');
    await fs.writeFile("nested/flows/f.hcl", "flow {}");
    await fs.mkdir("flows", { recursive: true });
    await fs.writeFile("flows/notes.md", "# not a flow");
    // A nested file under flows/ is not a Flow: handing it to the compiler
    // would read it as a model file and hide the model.
    await fs.mkdir("flows/nested", { recursive: true });
    await fs.writeFile("flows/nested/f.hcl", "flow {}");
    await fs.writeFile("main.hcl", 'system "drone" {}');

    expect(await readProjectSources(fs)).toEqual([
      { filename: "main.hcl", content: 'system "drone" {}' },
    ]);
  });

  it("excludes non-.hcl files", async () => {
    await fs.mkdir("views", { recursive: true });
    await fs.writeFile("views/overview.json", "{}");
    await fs.writeFile("notes.md", "# stray note outside docs/");
    await fs.writeFile("main.hcl", 'system "x" {}');

    const sources = await readProjectSources(fs);
    expect(sources).toEqual([
      { filename: "main.hcl", content: 'system "x" {}' },
    ]);
  });

  it("includes Markdown files under docs/ so the compiler sees them (W018)", async () => {
    await fs.mkdir("docs", { recursive: true });
    await fs.writeFile("docs/motor.md", "# Motor\n");
    await fs.writeFile("main.hcl", 'system "x" {}');

    const sources = await readProjectSources(fs);
    expect(
      sources.toSorted((a, b) => a.filename.localeCompare(b.filename)),
    ).toEqual([
      { filename: "docs/motor.md", content: "# Motor\n" },
      { filename: "main.hcl", content: 'system "x" {}' },
    ]);
  });

  it("includes .hcl files inside views/ in the compilation sources", async () => {
    await fs.mkdir("views", { recursive: true });
    await fs.writeFile(
      "views/overview.hcl",
      'view "overview" { system = "main" }',
    );
    await fs.writeFile("main.hcl", "# empty project without system main");

    const sources = await readProjectSources(fs);
    expect(
      sources.toSorted((a, b) => a.filename.localeCompare(b.filename)),
    ).toEqual([
      { filename: "main.hcl", content: "# empty project without system main" },
      {
        filename: "views/overview.hcl",
        content: 'view "overview" { system = "main" }',
      },
    ]);
  });

  it("returns an empty array when there is no main.hcl, views or docs", async () => {
    await fs.writeFile("notes.txt", "just some notes");
    expect(await readProjectSources(fs)).toEqual([]);
    const emptyStore = new InMemoryProjectStore();
    const emptyProject = await emptyStore.createProject("empty-probe");
    const emptyFs = openProjectFs(emptyStore, emptyProject.id);
    expect(await readProjectSources(emptyFs)).toEqual([]);
  });

  it("unpacks example diagrams into views/ at the project root without duplicating", async () => {
    const files = [
      { path: "main.hcl", content: 'system "apollo" {}' },
      {
        path: "views/main.hcl",
        content: 'view "main" { system = "apollo" }',
      },
    ];

    // Built on this file's own store, not the app-wide `projectStore`: a
    // project's id comes from the slug of its name, so creating the same name
    // twice in a shared store is now a duplicate-address error (which is
    // exactly what a test that runs repeatedly would hit).
    const project = await store.createProject("apollo-test");
    const projFs = openProjectFs(store, project.id);
    await populateProjectFiles(projFs, files);

    const rootEntries = await projFs.readdir(".");
    const rootNames = rootEntries.map((e) => e.name);
    expect(rootNames).toContain("main.hcl");
    expect(rootNames).toContain("views");
    expect(rootNames).not.toContain(".rhizome");

    const views = await projFs.readdir("views");
    expect(views.map((e) => e.name)).toContain("main.hcl");

    // Compilation sources are the marker and the diagram layouts, matching
    // rhizome-core's own file discovery.
    const sources = await readProjectSources(projFs);
    expect(sources.map((s) => s.filename).toSorted()).toEqual([
      "main.hcl",
      "views/main.hcl",
    ]);
  });
});

describe("isProjectSource", () => {
  it("accepts the marker, views/ and flows/ .hcl files and docs/ .md files", () => {
    for (const path of [
      "main.hcl",
      "views/overview.hcl",
      "views/nested/overview.hcl",
      "flows/mission-signal-check.hcl",
      "docs/motor.md",
      "docs/sub/bar.md",
    ]) {
      expect(isProjectSource(path), path).toBe(true);
    }
  });

  it("rejects everything else, including other root-level .hcl files", () => {
    for (const path of [
      "system.hcl",
      "project.hcl",
      "views.hcl",
      "flows.hcl",
      "components/imu.hcl",
      "sub/main.hcl",
      "sub/views/v.hcl",
      "sub/flows/f.hcl",
      "flows/nested/flow.hcl",
      "flows/notes.md",
      "views/notes.md",
      "docs/motor.hcl",
      "README.md",
      "../main.hcl",
      "",
    ]) {
      expect(isProjectSource(path), path).toBe(false);
    }
  });
});

describe("isFlowSource", () => {
  it("matches only .hcl files directly under flows/", () => {
    expect(isFlowSource("flows/mission-signal-check.hcl")).toBe(true);
    expect(isFlowSource("./flows/mission-signal-check.hcl")).toBe(true);
    expect(isFlowSource("flows/nested/flow.hcl")).toBe(false);
    expect(isFlowSource("flows/notes.md")).toBe(false);
    expect(isFlowSource("views/mission.hcl")).toBe(false);
    expect(isFlowSource("sub/flows/f.hcl")).toBe(false);
    expect(isFlowSource("flows.hcl")).toBe(false);
    expect(isFlowSource("flows/../escape.hcl")).toBe(false);
  });
});

// Mirrors the paths in rhizome-core's `only_scripts_are_run`.
describe("isScriptSource and isScriptModule", () => {
  it("run what is directly in scripts/ and import the rest from there", () => {
    expect(isScriptSource("scripts/a.js")).toBe(true);
    expect(isScriptModule("scripts/a.js")).toBe(true);
    expect(isScriptSource("scripts/a/b.js")).toBe(false);
    expect(isScriptModule("scripts/a/b.js")).toBe(true);
    for (const path of [
      "a.js",
      "scripts/.a.js",
      "scripts/.a/b.js",
      "scripts/a.ts",
      "x/scripts/a.js",
    ]) {
      expect(isScriptSource(path), path).toBe(false);
      expect(isScriptModule(path), path).toBe(false);
    }
  });
});
