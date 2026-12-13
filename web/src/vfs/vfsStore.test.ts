// Browser-store behavior beyond the shared contract: id scoping, reading
// broken or old blobs, the session read cache (how often the backend is
// actually touched), and the create/delete console announcements. The
// storage-agnostic suite lives in store.contract.test.ts; the server store's
// own behavior is in serverStore.test.ts.
import { describe, expect, it, vi } from "vitest";
import {
  LocalStorageProjectStore,
  memoryBackend,
  type VfsBackend,
  VfsProjectStore,
} from "./vfsStore";
import { openProjectFs } from "./fs";
import { readProjectSources } from "./compile";
import { emptyVfsData, type VfsData } from "./operations";

describe("node operations stay in their project even if ids collide", () => {
  // Defense in depth. `sanitizeVfsData` drops duplicate node ids on load, so a
  // store cannot normally hold one -- but `memoryBackend` takes a blob as-is,
  // which is how this reaches the ops. If the scoping ever regressed, a write
  // in one project would silently rewrite another's same-id node: exactly the
  // cross-project wipe of Task 119a, one layer down.
  const colliding = (): VfsData => {
    const file = (projectId: string) => ({
      id: "shared",
      projectId,
      parentId: null,
      name: "main.hcl",
      kind: "file" as const,
      content: projectId,
      revision: 0,
      updatedAt: "t0",
    });
    return {
      version: 1 as const,
      projects: [
        { id: "alpha", name: "alpha", createdAt: "t0", updatedAt: "t0" },
        { id: "beta", name: "beta", createdAt: "t0", updatedAt: "t0" },
      ],
      // Two nodes at one id, one per project: the shape the sanitizer refuses.
      nodes: [file("alpha"), file("beta")],
    };
  };

  const nodesOf = async (store: VfsProjectStore, projectId: string) =>
    (await store.listNodes(projectId)).map((n) => ({
      id: n.id,
      parentId: n.parentId,
      name: n.name,
      ...(n.kind === "file" ? { content: n.content } : {}),
    }));

  it("scopes the id-only operations to the project they were called for", async () => {
    // [the call, how many nodes the project it was called for is left with]
    const cases: [(s: VfsProjectStore) => Promise<void>, number][] = [
      [(s) => s.updateFileContent("beta", "shared", "beta's edit"), 1],
      [(s) => s.renameNode("beta", "shared", "renamed.hcl"), 1],
      [(s) => s.deleteNode("beta", "shared"), 0],
    ];
    const untouched = [
      { id: "shared", parentId: null, name: "main.hcl", content: "alpha" },
    ];
    for (const [call, kept] of cases) {
      const store = new VfsProjectStore(memoryBackend(colliding()));
      await call(store);
      expect(await nodesOf(store, "alpha")).toEqual(untouched);
      expect(await store.listNodes("beta")).toHaveLength(kept);
    }
  });

  it("scopes a re-parent to the project it was called for", async () => {
    const blob = colliding();
    const dir = (projectId: string) => ({
      id: `${projectId}-views`,
      projectId,
      parentId: null,
      name: "views",
      kind: "directory" as const,
    });
    blob.nodes = [...blob.nodes, dir("alpha"), dir("beta")];
    const store = new VfsProjectStore(memoryBackend(blob));

    // Move beta's file under beta's directory. Ids collide across projects, so
    // an unscoped rewrite would drag alpha's file along to alpha's directory.
    await store.moveNode("beta", "shared", "beta-views");

    const alpha = await nodesOf(store, "alpha");
    expect(alpha.find((n) => n.id === "shared")?.parentId).toBe(null);
    expect(alpha.some((n) => n.parentId === "beta-views")).toBe(false);
  });
});

describe("ambiguous ids in a stored blob", () => {
  // A node id has to be unique across the whole VFS: every operation in
  // ./operations resolves a node against all of `nodes` at once, so two nodes
  // at one id make a write ambiguous -- `updateFileContent` rewrites *every*
  // match, which is how a write in one project landed in another (TASKS/
  // FINISHED.md, Task 119a).
  //
  // Only the localStorage backend runs this case: the server store loads
  // one project at a time with path-derived ids (`local/apollo-11/main.hcl`),
  // which cannot collide this way.
  const project = (id: string) => ({
    id,
    name: id,
    createdAt: "2024-01-01T00:00:00Z",
    updatedAt: "2024-01-01T00:00:00Z",
  });
  const file = (id: string, projectId: string, content: string) => ({
    id,
    projectId,
    parentId: null,
    name: "main.hcl",
    kind: "file",
    content,
    revision: 0,
    updatedAt: "2024-01-01T00:00:00Z",
  });
  const blob = {
    version: 1,
    projects: [project("local/apollo-11"), project("local/drone")],
    nodes: [
      file("shared", "local/apollo-11", "apollo's content"),
      file("shared", "local/drone", "drone's content"),
    ],
  };

  it("keeps one node when a blob has two at the same id", async () => {
    const map = new Map<string, string>([["ambiguous", JSON.stringify(blob)]]);
    const store = new LocalStorageProjectStore(
      {
        getItem: (key) => map.get(key) ?? null,
        setItem: (key, value) => void map.set(key, value),
      },
      "ambiguous",
    );

    expect((await store.listNodes("local/apollo-11")).map((n) => n.id)).toEqual(
      ["shared"],
    );
    expect(await store.listNodes("local/drone")).toEqual([]);
    // The consequence that matters: writing the survivor no longer reaches
    // across into the project that shared its id.
    await store.updateFileContent("local/apollo-11", "shared", "edited");
    const survivors = await store.listNodes("local/apollo-11");
    expect(survivors).toHaveLength(1);
    expect(survivors[0]).toMatchObject({ content: "edited", revision: 1 });
  });
});

describe("project ids from before namespaces", () => {
  // Project ids used to be bare slugs. A browser that stored projects back
  // then reads them as local projects (`drone` becomes `local/drone`), with
  // their files, and stores the new ids on its next write.
  it("reads a stored slug id as the local project, files included", async () => {
    const map = new Map<string, string>([
      [
        "old",
        JSON.stringify({
          version: 1,
          projects: [
            { id: "drone", name: "Drone", createdAt: "t0", updatedAt: "t0" },
          ],
          nodes: [
            {
              id: "n1",
              projectId: "drone",
              parentId: null,
              name: "main.hcl",
              kind: "file",
              content: 'system "drone" {}',
              revision: 0,
              updatedAt: "t0",
            },
          ],
        }),
      ],
    ]);
    const storage = {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => void map.set(key, value),
    };
    const store = new LocalStorageProjectStore(storage, "old");
    expect((await store.listProjects()).map((p) => p.id)).toEqual([
      "local/drone",
    ]);
    const fs = openProjectFs(store, "local/drone");
    expect(await fs.readFile("main.hcl")).toBe('system "drone" {}');

    await fs.writeFile("main.hcl", 'system "drone2" {}');
    const stored = JSON.parse(map.get("old") ?? "{}") as VfsData;
    expect(stored.projects.map((p) => p.id)).toEqual(["local/drone"]);
    expect(stored.nodes.map((n) => n.projectId)).toEqual(["local/drone"]);
  });
});

describe("VfsProjectStore read cache", () => {
  // The store hands every backend the *whole* VFS on every call, so a
  // read-mostly workload — the modeling editor reads the project's files on
  // open, then again on every view switch, and the file facade calls
  // listNodes once per readdir/readFile/stat — pays for one full transfer
  // per filesystem call. These tests pin how often the backend is reached
  // for real; "what the store does with the data" is store.contract.test.ts's
  // job.
  interface CountingBackend {
    backend: VfsBackend;
    reads: () => number;
    writes: () => number;
    setFailingWrites: (failing: boolean) => void;
  }

  function makeCountingBackend(): CountingBackend {
    let data: VfsData = emptyVfsData();
    let reads = 0;
    let writes = 0;
    let failingWrites = false;
    return {
      backend: {
        read: () => {
          reads += 1;
          return Promise.resolve(data);
        },
        write: (next) => {
          writes += 1;
          if (failingWrites) return Promise.reject(new Error("disk full"));
          data = next;
          return Promise.resolve();
        },
      },
      reads: () => reads,
      writes: () => writes,
      setFailingWrites: (failing) => {
        failingWrites = failing;
      },
    };
  }

  // A deterministic clock, so revision/updatedAt assertions never depend on
  // wall-clock resolution.
  function makeStore(backend: VfsBackend): VfsProjectStore {
    let tick = 0;
    return new VfsProjectStore(backend, () => `t${String(tick++)}`);
  }

  it("reads the backend once, however many reads follow", async () => {
    const counting = makeCountingBackend();
    const store = makeStore(counting.backend);
    const project = await store.createProject("drone");
    // The create read the backend once (nothing was cached yet) and wrote
    // the result back; everything after it must be free.
    expect(counting.reads()).toBe(1);
    expect(counting.writes()).toBe(1);

    await store.listProjects();
    await store.listNodes(project.id);
    await store.listProjects();

    expect(counting.reads()).toBe(1);
    expect(counting.writes()).toBe(1);
  });

  it("coalesces reads that start before the first one has landed", async () => {
    // readProjectSources fans one readFile out per project file, all at
    // once, on a page that has not read anything yet — without
    // single-flight, every one of them would miss the cache and fetch.
    const counting = makeCountingBackend();
    const store = makeStore(counting.backend);
    const project = await store.createProject("drone");
    const readsBefore = counting.reads();

    await Promise.all([
      store.listNodes(project.id),
      store.listNodes(project.id),
      store.listProjects(),
    ]);

    expect(counting.reads()).toBe(readsBefore);
  });

  it("serves a mutation's result to later reads without reaching the backend", async () => {
    const counting = makeCountingBackend();
    const store = makeStore(counting.backend);
    const project = await store.createProject("drone");
    const file = await store.createFile(
      project.id,
      null,
      "main.hcl",
      'system "drone" {}',
    );
    expect(counting.reads()).toBe(1);
    expect(counting.writes()).toBe(2);

    const [node] = await store.listNodes(project.id);
    expect(node?.id).toBe(file.id);
    expect(counting.reads()).toBe(1);
  });

  it("keeps both writes when two mutations overlap", async () => {
    // Without ordering, both mutations derive from the same snapshot and
    // the second save erases the first one's file.
    const counting = makeCountingBackend();
    const store = makeStore(counting.backend);
    const project = await store.createProject("p");

    await Promise.all([
      store.createFile(project.id, null, "a.hcl", ""),
      store.createFile(project.id, null, "b.hcl", ""),
    ]);

    const names = (await store.listNodes(project.id))
      .map((n) => n.name)
      .toSorted();
    expect(names).toEqual(["a.hcl", "b.hcl"]);
  });

  it("re-reads from the backend after a save that failed", async () => {
    // The cache would otherwise keep state the backend never accepted.
    const counting = makeCountingBackend();
    const store = makeStore(counting.backend);
    const project = await store.createProject("drone");
    const readsBefore = counting.reads();

    counting.setFailingWrites(true);
    await expect(
      store.createFile(project.id, null, "a.hcl", ""),
    ).rejects.toThrow("disk full");
    counting.setFailingWrites(false);

    await store.listProjects();
    expect(counting.reads()).toBe(readsBefore + 1);
  });

  it("reads a project's sources through the file facade in one pass", async () => {
    // The page-open path: mkdir, two writes, then readProjectSources — which
    // is a readdir plus one readFile per source file.
    const counting = makeCountingBackend();
    const store = makeStore(counting.backend);
    const project = await store.createProject("drone");
    const fs = openProjectFs(store, project.id);
    await fs.mkdir("docs", { recursive: true });
    await fs.writeFile("main.hcl", 'system "drone" {}');
    await fs.writeFile("docs/motor.md", "# motor");
    const readsBefore = counting.reads();

    const sources = await readProjectSources(fs);

    expect(sources.map((s) => s.filename).toSorted()).toEqual([
      "docs/motor.md",
      "main.hcl",
    ]);
    expect(counting.reads()).toBe(readsBefore);
  });

  it("starts empty in a new store, so a reload re-reads the backend", async () => {
    // The cache is per store instance and never persisted: a page reload
    // builds a new one, which is the only invalidation this design has.
    const counting = makeCountingBackend();
    const first = makeStore(counting.backend);
    const project = await first.createProject("drone");
    await first.createFile(project.id, null, "a.hcl", "");

    const second = makeStore(counting.backend);
    expect((await second.listNodes(project.id)).map((n) => n.name)).toEqual([
      "a.hcl",
    ]);
    expect(counting.reads()).toBe(2);
  });
});

describe("VfsProjectStore lifecycle logging", () => {
  // Creating and deleting a project are the two moments worth seeing in the
  // browser console, and the store is where every backend and every caller
  // (the /projects page, the navbar's tour flow, Storybook's seeds) funnels
  // through — so one line here covers all of them. Each message carries the
  // name *and* the id, because the id is the project's address (the slug in
  // /projects/<id>/…), which is what a reader needs to find it again.

  // Captures console.log for the duration of one test and returns the lines a
  // developer would have seen. Set up per test rather than once for the suite
  // so the real console is untouched for every other test in this file.
  async function captureLogs(run: () => Promise<void>): Promise<string[]> {
    const lines: string[] = [];
    const spy = vi
      .spyOn(console, "log")
      .mockImplementation((...args: unknown[]) => {
        lines.push(args.map(String).join(" "));
      });
    try {
      await run();
    } finally {
      spy.mockRestore();
    }
    return lines;
  }

  it("logs the name and address of a created project", async () => {
    const store = new VfsProjectStore(memoryBackend(), () => "t0");
    const lines = await captureLogs(async () => {
      await store.createProject("Drone System");
    });
    expect(lines).toEqual([
      'VfsProjectStore: created project "Drone System" (local/drone-system)',
    ]);
  });

  it("logs the name and address of a deleted project", async () => {
    const store = new VfsProjectStore(memoryBackend(), () => "t0");
    // Created outside the capture, so the assertion below is exactly the one
    // delete line and not the create line before it.
    const project = await store.createProject("Drone System");
    const lines = await captureLogs(async () => {
      await store.deleteProject(project.id);
    });
    expect(lines).toEqual([
      'VfsProjectStore: deleted project "Drone System" (local/drone-system)',
    ]);
  });

  it("logs nothing when the store refuses the operation", async () => {
    // A refusal is not a lifecycle event: a line saying "created" or "deleted"
    // for work that never happened is the one thing this log must not print.
    const store = new VfsProjectStore(memoryBackend(), () => "t0");
    await store.createProject("Drone System");
    const lines = await captureLogs(async () => {
      await expect(store.createProject("Drone System")).rejects.toThrow();
      await expect(store.deleteProject("does-not-exist")).rejects.toThrow();
    });
    expect(lines).toEqual([]);
  });

  it("logs nothing when the backend rejects the write", async () => {
    // The mutation itself succeeded — the data was built and the cache already
    // holds it — but nothing was persisted, so the project does not exist.
    // This is why the log waits for the write to settle rather than sitting
    // next to ops.createProject, where it would have already fired.
    const failing: VfsBackend = {
      read: () => Promise.resolve(emptyVfsData()),
      write: () => Promise.reject(new Error("disk full")),
    };
    const store = new VfsProjectStore(failing, () => "t0");
    const lines = await captureLogs(async () => {
      await expect(store.createProject("Drone System")).rejects.toThrow(
        "disk full",
      );
    });
    expect(lines).toEqual([]);
  });
});

describe("VfsProjectStore persisted-size reporting", () => {
  // Every mutation funnels through mutate(), so one reporter there covers all
  // backends and all operations — the byte size of the blob that was just
  // persisted, measured as the UTF-8 length of the canonical JSON the
  // backends themselves write. Reads report nothing: the blob did not change.
  function byteLengthOf(value: unknown): number {
    return new TextEncoder().encode(JSON.stringify(value)).length;
  }

  it("reports the persisted blob size after a mutation", async () => {
    const sizes: number[] = [];
    const store = new VfsProjectStore(
      memoryBackend(),
      () => "t0",
      () => "fixed-id",
      (bytes) => sizes.push(bytes),
    );
    await store.createProject("Drone System");
    expect(sizes).toHaveLength(1);
    expect(sizes[0]).toBeGreaterThan(0);
  });

  it("reports the exact canonical JSON size, growing with content", async () => {
    // A recording backend captures the very object handed to write(), so the
    // expected size is computed from the persisted blob itself rather than
    // reconstructed — key order and all.
    let written: VfsData | null = null;
    const recording: VfsBackend = {
      read: () => Promise.resolve(emptyVfsData()),
      write: (data) => {
        written = data;
        return Promise.resolve();
      },
    };
    const sizes: number[] = [];
    const store = new VfsProjectStore(
      recording,
      () => "t0",
      () => "fixed-id",
      (bytes) => sizes.push(bytes),
    );
    const project = await store.createProject("Drone System");
    await store.createFile(project.id, null, "main.hcl", 'system "x" {}\n');
    expect(sizes).toHaveLength(2);
    const [afterCreate, afterFile] = sizes;
    if (afterCreate === undefined || afterFile === undefined) {
      throw new Error("expected a size report per mutation");
    }
    expect(afterFile).toBeGreaterThan(afterCreate);
    expect(afterFile).toBe(byteLengthOf(written));
  });

  it("reports nothing for reads", async () => {
    const sizes: number[] = [];
    const store = new VfsProjectStore(
      memoryBackend(),
      () => "t0",
      () => "fixed-id",
      (bytes) => sizes.push(bytes),
    );
    await store.createProject("Drone System");
    sizes.length = 0;
    await store.listProjects();
    await store.listNodes("drone-system");
    expect(sizes).toEqual([]);
  });

  it("reports nothing when the backend rejects the write", async () => {
    // Nothing landed, so there is no new persisted size to describe — same
    // reason the lifecycle log stays silent in that case.
    const failing: VfsBackend = {
      read: () => Promise.resolve(emptyVfsData()),
      write: () => Promise.reject(new Error("disk full")),
    };
    const sizes: number[] = [];
    const store = new VfsProjectStore(
      failing,
      () => "t0",
      () => "fixed-id",
      (bytes) => sizes.push(bytes),
    );
    await expect(store.createProject("Drone System")).rejects.toThrow(
      "disk full",
    );
    expect(sizes).toEqual([]);
  });

  it("needs no reporter at all", async () => {
    // Every existing construction site omits it: mutations must work exactly
    // as before when nothing is wired up.
    const store = new VfsProjectStore(memoryBackend(), () => "t0");
    const project = await store.createProject("Drone System");
    expect(project.name).toBe("Drone System");
  });
});
