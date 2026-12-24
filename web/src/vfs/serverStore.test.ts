// What the server store sends and how it treats the answers, against a fake
// folder-mode server (../testing/fakeFolderServer). The storage-agnostic
// rules are store.contract.test.ts's job.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Project } from "./types";
import { nodePaths } from "./tree";
import {
  type RejectedDraft,
  RESAVE_MAX_MS,
  RESAVE_MS,
  ServerProjectStore,
} from "./serverStore";
import {
  DuplicateProjectError,
  InvalidProjectNameError,
  TrashedProjectError,
} from "./slug";
import {
  dropProjectHistory,
  fileTransaction,
  projectHistory,
  type FileChange,
} from "../history/projectHistory";
import { openProjectFs } from "./fs";
import { withSaveLabel } from "./saveHints";
import {
  type FakeFolderServer,
  makeFakeFolderServer,
} from "../testing/fakeFolderServer";

const page = vi.hoisted(() => ({ unloading: false }));
vi.mock("./unloading", async (original) => ({
  ...(await original<typeof import("./unloading")>()),
  isUnloading: () => page.unloading,
}));

const BASE = "http://rhizome-server";

/** A store as one tab: its own tab id and display name. */
function tab(
  server: FakeFolderServer,
  id = "tab-a",
  name = "alice",
  fetchImpl: FakeFolderServer["fetch"] = server.fetch,
): ServerProjectStore {
  return new ServerProjectStore(BASE, {
    fetch: fetchImpl,
    now: () => "2024-06-01T00:00:00.000Z",
    headers: () => ({
      "x-rhizome-tab": id,
      "x-rhizome-name": encodeURIComponent(name),
    }),
  });
}

/** `METHOD path` of every call, for asserting what went over the wire. */
function sent(server: FakeFolderServer): string[] {
  return server.calls.map(
    (call) => `${call.method} ${call.url.replace(BASE, "")}`,
  );
}

describe("ServerProjectStore", () => {
  it("loads nothing up front, then the list and one project at a time", async () => {
    const server = makeFakeFolderServer();
    server.seed("apollo", { "main.hcl": 'system "a" {}\n' });
    server.seed("drone", {
      "main.hcl": 'system "d" {}\n',
      views: null,
      "views/main.hcl": "view {}\n",
    });
    const store = tab(server);
    expect(server.calls).toEqual([]);

    const projects = await store.listProjects();
    expect(projects.map((p) => [p.id, p.name])).toEqual([
      ["local/apollo", "apollo"],
      ["local/drone", "drone"],
    ]);
    const nodes = await store.listNodes("local/drone");
    expect(nodes.map((n) => n.name).sort()).toEqual([
      "main.hcl",
      "main.hcl",
      "views",
    ]);
    // Cached: neither the list nor the project is fetched again.
    await store.listProjects();
    await store.listNodes("local/drone");
    expect(sent(server)).toEqual([
      "GET /api/projects",
      "GET /api/projects/local/drone/files",
    ]);
  });

  it("builds the tree from paths, adding parents the listing leaves out", async () => {
    const server = makeFakeFolderServer();
    server.seed("drone", {
      "main.hcl": "",
      "docs/deep/note.md": "hi",
    });
    const fs = openProjectFs(tab(server), "local/drone");
    expect(await fs.readFile("docs/deep/note.md")).toBe("hi");
    const paths = (await fs.readdir(".", { recursive: true })).map(
      (entry) => entry.path,
    );
    expect(paths.sort()).toEqual([
      "docs",
      "docs/deep",
      "docs/deep/note.md",
      "main.hcl",
    ]);
  });

  it("creates projects in the namespace it is given (database mode)", async () => {
    const server = makeFakeFolderServer();
    let asked = 0;
    const store = new ServerProjectStore(BASE, {
      fetch: server.fetch,
      now: () => "2024-06-01T00:00:00.000Z",
      headers: () => ({ "x-rhizome-tab": "tab-a" }),
      namespace: () => {
        asked++;
        return Promise.resolve("ada");
      },
    });
    const project = await store.createProject("Drone System");
    expect(project.id).toBe("ada/drone-system");
    // Its creator owns it: History and sharing offer their actions before
    // the project list is read again.
    expect(project.role).toBe("owner");
    expect(project.visibility).toBe("public");
    expect(asked).toBe(1);
    expect(sent(server)).toEqual(["GET /api/projects/ada/drone-system"]);
    // A rename before the first save keeps the namespace.
    const renamed = await store.renameProject(project.id, "Quad");
    expect(renamed.id).toBe("ada/quad");
  });

  it("creates a project in a namespace picked for this creation", async () => {
    const server = makeFakeFolderServer();
    let asked = 0;
    const store = new ServerProjectStore(BASE, {
      fetch: server.fetch,
      now: () => "2024-06-01T00:00:00.000Z",
      headers: () => ({ "x-rhizome-tab": "tab-a" }),
      namespace: () => {
        asked++;
        return Promise.resolve("ada");
      },
    });
    const project = await store.createProject("Rover", {
      namespace: "drone-team",
      visibility: "internal",
    });
    expect(project.id).toBe("drone-team/rover");
    expect(project.role).toBe("owner");
    expect(project.visibility).toBe("internal");
    // The chosen namespace replaces the default, so the account is not asked.
    expect(asked).toBe(0);
    expect(sent(server)).toEqual(["GET /api/projects/drone-team/rover"]);
    // A rename before the first save keeps the chosen namespace.
    const renamed = await store.renameProject(project.id, "Quad");
    expect(renamed.id).toBe("drone-team/quad");
    expect(renamed.visibility).toBe("internal");
  });

  it("sends the visibility only with the save that creates the project", async () => {
    const server = makeFakeFolderServer();
    const store = new ServerProjectStore(BASE, {
      fetch: server.fetch,
      namespace: () => Promise.resolve("local"),
    });
    const project = await store.createProject("Rover", {
      visibility: "internal",
    });
    await store.createFile(project.id, null, "main.hcl", "system {}");
    await store.createFile(project.id, null, "more.hcl", "system {}");
    const saves = server.calls
      .filter((call) => call.method === "PUT" || call.method === "PATCH")
      .map((call) => JSON.parse(call.body ?? "{}") as object);
    expect(saves).toHaveLength(2);
    expect(saves[0]).toMatchObject({ visibility: "internal" });
    expect(saves[1]).not.toHaveProperty("visibility");
  });

  it("keeps the listed namespace name after creating and renaming a project", async () => {
    const server = makeFakeFolderServer();
    let projects: Project[] = [];
    const store = new ServerProjectStore(BASE, {
      namespace: () => Promise.resolve("local"),
      fetch: (input, init) =>
        input === BASE + "/api/projects"
          ? Promise.resolve(Response.json({ projects }))
          : server.fetch(input, init),
    });
    expect(await store.listProjects()).toEqual([]);
    const created = await store.createProject("Drone");
    await store.createFile(created.id, null, "main.hcl", "system {}");
    projects = [{ ...created, namespaceDisplayName: "Anne Lovelace" }];
    expect((await store.listProjects())[0]?.namespaceDisplayName).toBe(
      "Anne Lovelace",
    );
    const renamed = await store.renameProject(created.id, "Rover");
    projects = [{ ...renamed, namespaceDisplayName: "Anne Lovelace" }];
    expect((await store.listProjects())[0]?.namespaceDisplayName).toBe(
      "Anne Lovelace",
    );
  });

  it("creates a project here and saves it with its first write", async () => {
    const server = makeFakeFolderServer();
    const store = tab(server);
    const project = await store.createProject("Drone System");
    expect(project).toMatchObject({
      id: "local/drone-system",
      name: "Drone System",
    });
    expect(project.visibility).toBeUndefined();
    // Only the address is checked: the server lists a project once it
    // holds `main.hcl`, so there is nothing to write yet.
    expect(sent(server)).toEqual(["GET /api/projects/local/drone-system"]);
    expect(await store.listProjects()).toEqual([project]);

    await store.createFile(project.id, null, "main.hcl", "system {}");
    expect(sent(server).slice(1)).toEqual([
      "GET /api/projects",
      "PUT /api/projects/local/drone-system/files",
    ]);
    const put = server.calls.at(-1);
    // "0": there is no such project on the server.
    expect(JSON.parse(put?.body ?? "{}")).toEqual({
      base_revision: "0",
      creation: expect.any(String) as string,
      files: [{ path: "main.hcl", content: "system {}" }],
    });
    expect(put?.tab).toBe("tab-a");
    expect(put?.name).toBe("alice");
    // Still listed under the name typed here, not the directory's.
    expect((await store.listProjects()).map((p) => p.name)).toEqual([
      "Drone System",
    ]);
  });

  it("writes a batch of files in one save", async () => {
    const server = makeFakeFolderServer();
    const store = tab(server);
    const project = await store.createProject("Drone");
    await store.writeFiles(project.id, [
      { path: "main.hcl", content: "system {}" },
      { path: "docs" },
      { path: "docs/note.md", content: "hi" },
    ]);
    const puts = server.calls.filter((call) => call.method === "PUT");
    expect(puts).toHaveLength(1);
    expect(JSON.parse(puts[0]?.body ?? "{}")).toEqual({
      base_revision: "0",
      creation: expect.any(String) as string,
      files: [
        { path: "docs" },
        { path: "docs/note.md", content: "hi" },
        { path: "main.hcl", content: "system {}" },
      ],
    });
    expect(server.projects.get("drone")?.version).toBe(1);
  });

  it("bases each write on the version it read or last saved", async () => {
    const server = makeFakeFolderServer();
    server.seed("drone", { "main.hcl": "a" });
    const store = tab(server);
    const fs = openProjectFs(store, "local/drone");
    await fs.writeFile("main.hcl", "b");
    await fs.writeFile("main.hcl", "c");
    const puts = server.calls.filter((call) => call.method === "PUT");
    expect(
      puts.map(
        (put) =>
          (JSON.parse(put.body ?? "{}") as { base_revision?: string })
            .base_revision,
      ),
    ).toEqual(["v1", "v2"]);
    // No version is read on its own: the files and each save answer it.
    expect(sent(server)).toEqual([
      "GET /api/projects/local/drone/files",
      "PUT /api/projects/local/drone/files",
      "PUT /api/projects/local/drone/files",
    ]);
    expect(server.projects.get("drone")?.files.get("main.hcl")).toBe("c");
  });

  it("refuses a write over a change it has not read", async () => {
    const server = makeFakeFolderServer();
    server.seed("drone", { "main.hcl": "a" });
    const store = tab(server);
    const fs = openProjectFs(store, "local/drone");
    expect(await fs.readFile("main.hcl")).toBe("a");
    // Someone else's save, which this tab has not reloaded yet; their
    // lock is gone by the time this tab writes.
    await openProjectFs(tab(server, "tab-b", "bob"), "local/drone").writeFile(
      "main.hcl",
      "theirs",
    );
    server.locks.clear();
    await expect(fs.writeFile("main.hcl", "mine")).rejects.toMatchObject({
      status: 409,
    });
    expect(server.projects.get("drone")?.files.get("main.hcl")).toBe("theirs");
    // The snapshot was dropped: the next read is the server's truth.
    expect(await fs.readFile("main.hcl")).toBe("theirs");
  });

  it("refuses the writes queued behind a refused one", async () => {
    const server = makeFakeFolderServer();
    server.seed("drone", { "main.hcl": "a", "b.md": "b", "c.md": "c" });
    const store = tab(server);
    const fs = openProjectFs(store, "local/drone");
    expect(await fs.readFile("main.hcl")).toBe("a");
    await openProjectFs(tab(server, "tab-b", "bob"), "local/drone").writeFile(
      "main.hcl",
      "theirs",
    );
    server.locks.clear();
    // Two edits typed on top of the old text, both queued before the first
    // one is answered.
    const results = await Promise.allSettled([
      fs.writeFile("main.hcl", "mine"),
      fs.writeFile("main.hcl", "mine, longer"),
    ]);
    expect(results).toMatchObject([
      { status: "rejected", reason: { status: 409 } },
      { status: "rejected", reason: { status: 409 } },
    ]);
    expect(server.projects.get("drone")?.files.get("main.hcl")).toBe("theirs");

    // An edit made after the refusal goes through, on top of their text.
    await fs.writeFile("b.md", "b2");
    const files = server.projects.get("drone")?.files;
    expect(files?.get("main.hcl")).toBe("theirs");
    expect(files?.get("b.md")).toBe("b2");
  });

  it("keeps the queued writes of other projects after a refusal", async () => {
    const server = makeFakeFolderServer();
    server.seed("drone", { "main.hcl": "a" });
    server.seed("apollo", { "main.hcl": "a" });
    server.locks.set("drone", { tab: "tab-b", name: "bob" });
    const store = tab(server);
    const drone = openProjectFs(store, "local/drone");
    const apollo = openProjectFs(store, "local/apollo");
    await drone.readFile("main.hcl");
    await apollo.readFile("main.hcl");
    const [refused, saved] = await Promise.allSettled([
      drone.writeFile("main.hcl", "b"),
      apollo.writeFile("main.hcl", "b"),
    ]);
    expect(refused.status).toBe("rejected");
    expect(saved.status).toBe("fulfilled");
    expect(server.projects.get("apollo")?.files.get("main.hcl")).toBe("b");
  });

  /** A fetch whose saves reach `server` or not, but never get their answer. */
  function losing(server: FakeFolderServer) {
    const net = { lose: null as "request" | "answer" | null };
    const fetchImpl: FakeFolderServer["fetch"] = async (input, init) => {
      const saving = (init?.method ?? "GET") !== "GET";
      if (!saving || net.lose === null) return server.fetch(input, init);
      if (net.lose === "answer") await server.fetch(input, init);
      throw new TypeError("Failed to fetch");
    };
    return { net, fetchImpl };
  }

  it("undoes a change whose save landed without an answer", async () => {
    const server = makeFakeFolderServer();
    server.seed("drone", { "main.hcl": "a", "b.md": "b", "c.md": "c" });
    const { net, fetchImpl } = losing(server);
    const fs = openProjectFs(
      tab(server, "tab-a", "alice", fetchImpl),
      "local/drone",
    );
    expect(await fs.readFile("main.hcl")).toBe("a");
    net.lose = "answer";
    await expect(fs.writeFile("main.hcl", "a2")).rejects.toThrow(TypeError);
    net.lose = null;
    expect(server.projects.get("drone")?.files.get("main.hcl")).toBe("a2");

    // Back to what the store last knew the server to have: still a save.
    await fs.writeFile("main.hcl", "a");
    await fs.writeFile("b.md", "b2");
    const reloaded = openProjectFs(tab(server, "tab-c"), "local/drone");
    expect(await reloaded.readFile("main.hcl")).toBe("a");
    expect(await reloaded.readFile("b.md")).toBe("b2");
    // Every save after the lost one was checked against a version again.
    const bases = server.calls
      .filter((call) => call.method !== "GET")
      .map(
        (call) =>
          (JSON.parse(call.body ?? "{}") as { base_revision?: string })
            .base_revision,
      );
    expect(bases).toEqual(["v1", "v2", "v3"]);
  });

  it("does the same when the server fails after storing a save", async () => {
    const server = makeFakeFolderServer();
    server.seed("drone", { "main.hcl": "a", "b.md": "b", "c.md": "c" });
    let failing = false;
    const store = tab(server, "tab-a", "alice", async (input, init) => {
      const answer = await server.fetch(input, init);
      return failing && init?.method !== undefined
        ? new Response("bad gateway", { status: 502 })
        : answer;
    });
    const fs = openProjectFs(store, "local/drone");
    await fs.readFile("main.hcl");
    failing = true;
    await expect(fs.writeFile("main.hcl", "a2")).rejects.toMatchObject({
      status: 502,
    });
    failing = false;
    await fs.writeFile("main.hcl", "a");
    expect(server.projects.get("drone")?.files.get("main.hcl")).toBe("a");
  });

  it("keeps an unsent edit and someone else's edit of another file", async () => {
    const server = makeFakeFolderServer();
    server.seed("drone", { "main.hcl": "a", "b.md": "b", "c.md": "c" });
    const { net, fetchImpl } = losing(server);
    const store = tab(server, "tab-a", "alice", fetchImpl);
    const fs = openProjectFs(store, "local/drone");
    await fs.readFile("main.hcl");
    net.lose = "request";
    await expect(fs.writeFile("main.hcl", "mine")).rejects.toThrow(TypeError);
    net.lose = null;
    await openProjectFs(tab(server, "tab-b", "bob"), "local/drone").writeFile(
      "b.md",
      "theirs",
    );
    server.locks.clear();

    // Reloading for their edit does not lose the unsent one.
    store.invalidate();
    expect(await fs.readFile("main.hcl")).toBe("mine");
    expect(await fs.readFile("b.md")).toBe("theirs");
    await fs.writeFile("c.md", "c2");
    const files = server.projects.get("drone")?.files;
    expect(Object.fromEntries(files ?? [])).toEqual({
      "main.hcl": "mine",
      "b.md": "theirs",
      "c.md": "c2",
    });
  });

  it("keeps someone else's edit over an unsent edit of the same file", async () => {
    const server = makeFakeFolderServer();
    server.seed("drone", { "main.hcl": "a", "b.md": "b", "c.md": "c" });
    const { net, fetchImpl } = losing(server);
    const dropped: string[][] = [];
    const store = new ServerProjectStore(BASE, {
      fetch: fetchImpl,
      headers: () => ({ "x-rhizome-tab": "tab-a" }),
      onConflict: (_, paths) => dropped.push(paths),
    });
    const fs = openProjectFs(store, "local/drone");
    await fs.readFile("main.hcl");
    net.lose = "request";
    await expect(fs.writeFile("main.hcl", "mine")).rejects.toThrow(TypeError);
    net.lose = null;
    await openProjectFs(tab(server, "tab-b", "bob"), "local/drone").writeFile(
      "main.hcl",
      "theirs",
    );
    server.locks.clear();
    // The retry was typed on top of the old text.
    await expect(fs.writeFile("main.hcl", "mine 2")).rejects.toMatchObject({
      status: 409,
    });
    expect(server.projects.get("drone")?.files.get("main.hcl")).toBe("theirs");
    expect(dropped).toEqual([["main.hcl"]]);
    expect(await fs.readFile("main.hcl")).toBe("theirs");
    await fs.writeFile("b.md", "b2");
    expect(server.projects.get("drone")?.files.get("main.hcl")).toBe("theirs");
  });

  describe("edits queued before someone else's change was taken in", () => {
    /** A tab that lost a save of `main.hcl`, which bob then changed. */
    async function afterOffline() {
      const server = makeFakeFolderServer();
      server.seed("drone", { "main.hcl": "a", "b.md": "b", "c.md": "c" });
      const { net, fetchImpl } = losing(server);
      const merged = vi.fn();
      const store = new ServerProjectStore(BASE, {
        fetch: fetchImpl,
        headers: () => ({ "x-rhizome-tab": "tab-a" }),
        onRemoteMerged: merged,
      });
      const fs = openProjectFs(store, "local/drone");
      await fs.readFile("main.hcl");
      net.lose = "request";
      await expect(fs.writeFile("main.hcl", "mine")).rejects.toThrow(TypeError);
      net.lose = null;
      await openProjectFs(tab(server, "tab-b", "bob"), "local/drone").writeFile(
        "main.hcl",
        "theirs",
      );
      server.locks.clear();
      const filesNow = () =>
        Object.fromEntries(server.projects.get("drone")?.files ?? []);
      return { server, net, store, fs, merged, filesNow };
    }

    it("saves the unrelated one and refuses the stale one after it", async () => {
      const { fs, merged, filesNow } = await afterOffline();
      const [unrelated, stale] = await Promise.allSettled([
        fs.writeFile("b.md", "b2"),
        fs.writeFile("main.hcl", "mine 2"),
      ]);
      expect(unrelated.status).toBe("fulfilled");
      expect(stale).toMatchObject({
        status: "rejected",
        reason: { status: 409 },
      });
      expect(filesNow()).toEqual({
        "main.hcl": "theirs",
        "b.md": "b2",
        "c.md": "c",
      });
      expect(merged).toHaveBeenCalledWith("local/drone");
      // Written on top of their text, it goes through.
      expect(await fs.readFile("main.hcl")).toBe("theirs");
      await fs.writeFile("main.hcl", "both");
      expect(filesNow()).toMatchObject({ "main.hcl": "both" });
    });

    it.each(["the same edit again", "an edit that changes nothing"])(
      "tells the page what it took in when there was nothing to save (%s)",
      async (kind) => {
        const server = makeFakeFolderServer();
        server.seed("drone", { "main.hcl": "a", "b.md": "b", "c.md": "c" });
        const { net, fetchImpl } = losing(server);
        const merged = vi.fn();
        const store = new ServerProjectStore(BASE, {
          fetch: fetchImpl,
          headers: () => ({ "x-rhizome-tab": "tab-a" }),
          onRemoteMerged: merged,
        });
        const fs = openProjectFs(store, "local/drone");
        await fs.readFile("main.hcl");
        net.lose = "answer";
        await expect(fs.writeFile("main.hcl", "mine")).rejects.toThrow(
          TypeError,
        );
        net.lose = null;
        server.locks.clear();
        const bob = openProjectFs(tab(server, "tab-b", "bob"), "local/drone");
        await bob.writeFile("b.md", "theirs");
        server.locks.clear();
        const saves = () =>
          server.calls.filter((call) => call.method !== "GET").length;
        const before = saves();

        if (kind === "the same edit again")
          await fs.writeFile("main.hcl", "mine");
        else await fs.writeFile("c.md", "c");
        expect(saves()).toBe(before);
        expect(merged).toHaveBeenCalledExactlyOnceWith("local/drone");
        // The page reads it, as it was told to, and edits it from there.
        await fs.writeFile("b.md", "both");
        expect(server.projects.get("drone")?.files.get("b.md")).toBe("both");
        expect(merged).toHaveBeenCalledTimes(1);
      },
    );

    it("refuses the stale one when the save in between fails too", async () => {
      const { net, fs, merged, filesNow } = await afterOffline();
      net.lose = "request";
      const first = fs.writeFile("b.md", "b2");
      const second = fs.writeFile("main.hcl", "mine 2");
      await expect(first).rejects.toThrow(TypeError);
      net.lose = null;
      await expect(second).rejects.toMatchObject({ status: 409 });
      // The page has their text to show, saved or not.
      expect(merged).toHaveBeenCalledWith("local/drone");
      expect(filesNow()).toMatchObject({ "main.hcl": "theirs" });
    });

    it.each([true, false])(
      "refuses the stale one after a reload (with an unsent edit: %s)",
      async (offline) => {
        const { server, store, fs, filesNow } = await afterOffline();
        if (!offline) {
          await fs.writeFile("b.md", "b2");
          server.locks.clear();
          expect(await fs.readFile("main.hcl")).toBe("theirs");
        }
        // Another project's save keeps the queue busy.
        server.seed("apollo", { "main.hcl": "x" });
        const apollo = openProjectFs(store, "local/apollo");
        await apollo.readFile("main.hcl");
        const first = apollo.writeFile("main.hcl", "x2");
        const stale = fs.writeFile("main.hcl", "mine 2");
        if (!offline) {
          const drone = server.projects.get("drone");
          drone?.files.set("main.hcl", "theirs 2");
          if (drone) drone.version += 1;
        }
        // Both have read the old text and are queued by now.
        for (let i = 0; i < 3; i++) await Promise.resolve();
        store.invalidate();
        await first;
        await expect(stale).rejects.toMatchObject({ status: 409 });
        expect(filesNow()["main.hcl"]).toBe(offline ? "theirs" : "theirs 2");
      },
    );
  });

  describe("edits made before a reload that only an edit asked for", () => {
    /** A tab that has read `main.hcl`, changed by bob and noticed since. */
    async function noticed(offline: boolean) {
      const server = makeFakeFolderServer();
      server.seed("drone", { "main.hcl": "a", "b.md": "b", "c.md": "c" });
      const { net, fetchImpl } = losing(server);
      const merged = vi.fn();
      const store = new ServerProjectStore(BASE, {
        fetch: fetchImpl,
        headers: () => ({ "x-rhizome-tab": "tab-a" }),
        onRemoteMerged: merged,
      });
      const fs = openProjectFs(store, "local/drone");
      await fs.readFile("main.hcl");
      if (offline) {
        net.lose = "request";
        await expect(fs.writeFile("main.hcl", "mine")).rejects.toThrow(
          TypeError,
        );
        net.lose = null;
      }
      await openProjectFs(tab(server, "tab-b", "bob"), "local/drone").writeFile(
        "main.hcl",
        "theirs",
      );
      server.locks.clear();
      store.invalidate();
      const filesNow = () =>
        Object.fromEntries(server.projects.get("drone")?.files ?? []);
      return { store, fs, merged, filesNow };
    }

    it.each([true, false])(
      "refuses the stale one next to an unrelated one (offline before: %s)",
      async (offline) => {
        const { fs, merged, filesNow } = await noticed(offline);
        const [unrelated, stale] = await Promise.allSettled([
          fs.writeFile("b.md", "b2"),
          fs.writeFile("main.hcl", "mine 2"),
        ]);
        expect(unrelated.status).toBe("fulfilled");
        expect(stale).toMatchObject({
          status: "rejected",
          reason: { status: 409 },
        });
        expect(filesNow()).toEqual({
          "main.hcl": "theirs",
          "b.md": "b2",
          "c.md": "c",
        });
        expect(merged).toHaveBeenCalledWith("local/drone");
        // Written on top of their text, it goes through.
        expect(await fs.readFile("main.hcl")).toBe("theirs");
        await fs.writeFile("main.hcl", "both");
        expect(filesNow()).toMatchObject({ "main.hcl": "both" });
      },
    );

    it("refuses it when the page reads the file while it is on its way", async () => {
      const { fs, filesNow } = await noticed(false);
      const stale = fs.writeFile("main.hcl", "mine 2");
      const read = fs.readFile("main.hcl");
      await expect(stale).rejects.toMatchObject({ status: 409 });
      expect(await read).toBe("theirs");
      expect(filesNow()).toMatchObject({ "main.hcl": "theirs" });
    });

    it.each(["replace", "remove", "move"])(
      "refuses it whatever it does to the file (%s)",
      async (kind) => {
        const { fs, filesNow } = await noticed(false);
        const edit = {
          replace: () => fs.writeFiles([{ path: "main.hcl", content: "x" }]),
          remove: () => fs.rm("main.hcl"),
          move: () => fs.rename("main.hcl", "other.hcl"),
        }[kind];
        await expect(edit?.()).rejects.toMatchObject({ status: 409 });
        expect(filesNow()).toMatchObject({ "main.hcl": "theirs" });
      },
    );
  });

  describe("a rename here while edits are not saved", () => {
    /** A tab whose edit of `main.hcl` got no answer. */
    async function failed() {
      const server = makeFakeFolderServer();
      server.seed("drone", { "main.hcl": "a", "b.md": "b" });
      const { net, fetchImpl } = losing(server);
      const unsaved = new Set<string>();
      const store = new ServerProjectStore(BASE, {
        fetch: fetchImpl,
        headers: () => ({ "x-rhizome-tab": "tab-a" }),
        onUnsaved: (id, waiting) => {
          if (waiting) unsaved.add(id);
          else unsaved.delete(id);
        },
      });
      const fs = openProjectFs(store, "local/drone");
      await fs.readFile("main.hcl");
      net.lose = "request";
      await expect(fs.writeFile("main.hcl", "mine")).rejects.toThrow(TypeError);
      net.lose = null;
      expect([...unsaved]).toEqual(["local/drone"]);
      const filesNow = () =>
        Object.fromEntries(server.projects.get("quad")?.files ?? []);
      return { server, store, unsaved, filesNow };
    }

    it("still says so at the new address, until they are", async () => {
      const { store, unsaved, filesNow } = await failed();
      const quad = await store.renameProject("local/drone", "Quad");
      expect([...unsaved]).toEqual([quad.id]);
      const fs = openProjectFs(store, quad.id);
      expect(await fs.readFile("main.hcl")).toBe("mine");
      await fs.writeFile("b.md", "b2");
      expect(filesNow()).toEqual({ "main.hcl": "mine", "b.md": "b2" });
      expect([...unsaved]).toEqual([]);
    });

    it("brings them along when the project was to be read again", async () => {
      const { server, store, unsaved, filesNow } = await failed();
      await openProjectFs(tab(server, "tab-b", "bob"), "local/drone").writeFile(
        "theirs.md",
        "t",
      );
      server.locks.clear();
      store.invalidate();
      const quad = await store.renameProject("local/drone", "Quad");
      expect([...unsaved]).toEqual([quad.id]);
      const fs = openProjectFs(store, quad.id);
      expect(await fs.readFile("theirs.md")).toBe("t");
      expect(await fs.readFile("main.hcl")).toBe("mine");
      await fs.writeFile("b.md", "b2");
      expect(filesNow()).toEqual({
        "main.hcl": "mine",
        "b.md": "b2",
        "theirs.md": "t",
      });
      expect([...unsaved]).toEqual([]);
    });
  });

  describe("a refused edit next to one that is not saved yet", () => {
    /** A tab with an unsaved `b.md` whose stale `main.hcl` was refused. */
    async function refused() {
      const server = makeFakeFolderServer();
      server.seed("drone", { "main.hcl": "a", "b.md": "b", "c.md": "c" });
      const { net, fetchImpl } = losing(server);
      const unsaved = new Set<string>();
      let between: (() => Promise<void>) | null = null;
      const store = new ServerProjectStore(BASE, {
        fetch: async (input, init) => {
          const run = init?.method === undefined ? null : between;
          if (run !== null) {
            between = null;
            await run();
          }
          return fetchImpl(input, init);
        },
        headers: () => ({ "x-rhizome-tab": "tab-a" }),
        onUnsaved: (id, waits) => {
          if (waits) unsaved.add(id);
          else unsaved.delete(id);
        },
      });
      const fs = openProjectFs(store, "local/drone");
      await fs.readFile("main.hcl");
      net.lose = "request";
      await expect(fs.writeFile("b.md", "mine")).rejects.toThrow(TypeError);
      net.lose = null;
      const remote = async (path: string, text: string) => {
        await openProjectFs(
          tab(server, "tab-b", "bob"),
          "local/drone",
        ).writeFile(path, text);
        server.locks.clear();
      };
      const filesOn = (slug: string) =>
        Object.fromEntries(server.projects.get(slug)?.files ?? []);
      return {
        store,
        fs,
        unsaved,
        remote,
        filesOn,
        before: (run: () => Promise<void>) => (between = run),
      };
    }

    it("says so until that one is saved, through a reload and a rename", async () => {
      const { store, fs, unsaved, remote, filesOn } = await refused();
      await remote("main.hcl", "theirs");
      await expect(fs.writeFile("main.hcl", "stale")).rejects.toMatchObject({
        status: 409,
      });
      expect([...unsaved]).toEqual(["local/drone"]);
      expect(await fs.readFile("main.hcl")).toBe("theirs");
      expect(await fs.readFile("b.md")).toBe("mine");
      expect([...unsaved]).toEqual(["local/drone"]);
      store.invalidate();
      expect(await fs.readFile("b.md")).toBe("mine");
      expect([...unsaved]).toEqual(["local/drone"]);
      const quad = await store.renameProject("local/drone", "Quad");
      expect([...unsaved]).toEqual([quad.id]);
      const moved = openProjectFs(store, quad.id);
      expect(await moved.readFile("b.md")).toBe("mine");
      expect([...unsaved]).toEqual([quad.id]);
      await moved.writeFile("c.md", "c2");
      expect(filesOn("quad")).toEqual({
        "main.hcl": "theirs",
        "b.md": "mine",
        "c.md": "c2",
      });
      expect([...unsaved]).toEqual([]);
    });

    it("keeps it when the server refuses the save with both", async () => {
      const { fs, unsaved, remote, before, filesOn } = await refused();
      before(() => remote("main.hcl", "theirs"));
      await expect(fs.writeFile("c.md", "c2")).rejects.toMatchObject({
        status: 409,
      });
      expect(await fs.readFile("b.md")).toBe("mine");
      // Only the refused one is gone.
      expect(await fs.readFile("c.md")).toBe("c");
      expect([...unsaved]).toEqual(["local/drone"]);
      await fs.writeFile("c.md", "c3");
      expect(filesOn("drone")).toEqual({
        "main.hcl": "theirs",
        "b.md": "mine",
        "c.md": "c3",
      });
      expect([...unsaved]).toEqual([]);
    });
  });

  describe("a read of unsaved edits that is overtaken", () => {
    /** A tab with an unsaved edit whose next reads wait for `answer`. */
    async function waiting() {
      const server = makeFakeFolderServer();
      server.seed("drone", { "main.hcl": "a", "b.md": "b" });
      const { net, fetchImpl } = losing(server);
      const held: (() => void)[] = [];
      let holding = false;
      const unsaved = new Set<string>();
      const conflicts: string[][] = [];
      const store = new ServerProjectStore(BASE, {
        fetch: async (input, init) => {
          const read = (init?.method ?? "GET") === "GET";
          const answer = await fetchImpl(input, init);
          if (read && holding && input !== `${BASE}/api/projects`)
            await new Promise<void>((resolve) => {
              held.push(resolve);
            });
          return answer;
        },
        headers: () => ({ "x-rhizome-tab": "tab-a" }),
        onConflict: (_, paths) => conflicts.push(paths),
        onUnsaved: (id, waits) => {
          if (waits) unsaved.add(id);
          else unsaved.delete(id);
        },
      });
      const fs = openProjectFs(store, "local/drone");
      await fs.readFile("main.hcl");
      net.lose = "request";
      await expect(fs.writeFile("main.hcl", "mine")).rejects.toThrow(TypeError);
      net.lose = null;
      store.invalidate();
      holding = true;
      const flush = async () => {
        for (let i = 0; i < 20; i++) await Promise.resolve();
      };
      const answer = async () => {
        holding = false;
        for (const go of held.splice(0)) go();
        await flush();
      };
      const filesNow = () =>
        Object.fromEntries(server.projects.get("drone")?.files ?? []);
      return { server, store, fs, unsaved, conflicts, flush, answer, filesNow };
    }

    it.each([
      ["refreshing the list", (s: ServerProjectStore) => s.refreshList()],
      [
        "invalidating again and again",
        (s: ServerProjectStore) => {
          s.invalidate();
          s.invalidate();
          return Promise.resolve();
        },
      ],
      [
        "looking at a past state",
        async (s: ServerProjectStore) => {
          await s.pin("local/drone", "revision=1");
          await s.pin("local/drone", "");
        },
      ],
    ])("keeps them after %s", async (_, overtake) => {
      const { store, fs, unsaved, flush, answer, filesNow } = await waiting();
      const read = fs.readFile("main.hcl");
      await flush();
      const overtaking = overtake(store);
      await flush();
      await answer();
      await overtaking;
      expect(await read).toBe("mine");
      expect([...unsaved]).toEqual(["local/drone"]);
      // Opened again, from wherever.
      expect(await fs.readFile("main.hcl")).toBe("mine");
      await fs.writeFile("b.md", "b2");
      expect(filesNow()).toEqual({ "main.hcl": "mine", "b.md": "b2" });
      expect([...unsaved]).toEqual([]);
    });

    it("keeps them while a past state is shown", async () => {
      const { store, fs, unsaved, answer } = await waiting();
      await answer();
      await store.pin("local/drone", "revision=1");
      await store.listNodes("local/drone");
      expect([...unsaved]).toEqual(["local/drone"]);
      await store.pin("local/drone", "");
      expect(await fs.readFile("main.hcl")).toBe("mine");
    });

    it("saves an edit whose look-up was overtaken together with them", async () => {
      const { store, fs, flush, answer, filesNow } = await waiting();
      const edit = fs.writeFile("b.md", "b2");
      await flush();
      store.invalidate();
      await answer();
      await edit;
      expect(filesNow()).toEqual({ "main.hcl": "mine", "b.md": "b2" });
      // Nothing old is merged in again later.
      await fs.writeFile("main.hcl", "later");
      store.invalidate();
      expect(await fs.readFile("main.hcl")).toBe("later");
    });

    it("tells once which of them lost", async () => {
      const { server, store, fs, conflicts, flush, answer } = await waiting();
      const main = openProjectFs(tab(server, "tab-b", "bob"), "local/drone");
      await main.writeFile("main.hcl", "theirs");
      server.locks.clear();
      const read = fs.readFile("main.hcl");
      await flush();
      store.invalidate();
      await answer();
      await read;
      expect(await fs.readFile("main.hcl")).toBe("theirs");
      expect(conflicts).toEqual([["main.hcl"]]);
    });
  });

  describe("undo and redo of an edit over several files", () => {
    afterEach(() => {
      dropProjectHistory("local/drone");
    });

    /** A tab that renamed "a" to "b" in two files and moved a third one. */
    async function renamed() {
      const server = makeFakeFolderServer();
      server.seed("drone", { "main.hcl": "a", "z.hcl": "a", "a.md": "doc" });
      const { net, fetchImpl } = losing(server);
      const store = new ServerProjectStore(BASE, {
        fetch: fetchImpl,
        headers: () => ({ "x-rhizome-tab": "tab-a" }),
      });
      const fs = openProjectFs(store, "local/drone");
      const history = projectHistory("local/drone");
      await history.execute(
        fileTransaction({
          label: "rename",
          fs,
          run: async (): Promise<FileChange[]> => {
            await fs.writeFile("main.hcl", "b");
            await fs.writeFile("z.hcl", "b");
            await fs.rename("a.md", "b.md");
            return [
              { path: "main.hcl", before: "a", after: "b" },
              { path: "z.hcl", before: "a", after: "b" },
              { path: "b.md", before: null, after: "doc" },
              { path: "a.md", before: "doc", after: null },
            ];
          },
        }),
      );
      const remote = async (path: string, text: string) => {
        server.locks.clear();
        await openProjectFs(
          tab(server, "tab-b", "bob"),
          "local/drone",
        ).writeFile(path, text);
        server.locks.clear();
      };
      const version = () => server.projects.get("drone")?.version;
      const filesNow = () =>
        Object.fromEntries(server.projects.get("drone")?.files ?? []);
      return { net, store, fs, history, remote, version, filesNow };
    }
    const before = { "main.hcl": "a", "z.hcl": "a", "a.md": "doc" };
    const after = { "main.hcl": "b", "z.hcl": "b", "b.md": "doc" };

    it("saves each step once", async () => {
      const { history, version, filesNow } = await renamed();
      const start = version() ?? 0;
      expect(await history.undo()).toBe(true);
      expect(filesNow()).toEqual(before);
      expect(version()).toBe(start + 1);
      expect(await history.redo()).toBe(true);
      expect(filesNow()).toEqual(after);
      expect(version()).toBe(start + 2);
    });

    it.each(["undo", "redo"] as const)(
      "leaves every file alone when an offline spell hid a change (%s)",
      async (step) => {
        const { net, fs, history, remote, filesNow } = await renamed();
        if (step === "redo") await history.undo();
        const state = filesNow();
        net.lose = "request";
        await expect(fs.writeFile("notes.md", "n")).rejects.toThrow(TypeError);
        net.lose = null;
        await remote("z.hcl", "theirs");
        await expect(history[step]()).rejects.toMatchObject({ status: 409 });
        expect(filesNow()).toMatchObject({ ...state, "z.hcl": "theirs" });
        expect(await fs.readFile("z.hcl")).toBe("theirs");
        expect(await fs.readFile("main.hcl")).toBe(state["main.hcl"]);
        expect(history.canUndo || history.canRedo).toBe(false);
      },
    );

    it.each(
      (["undo", "redo"] as const).flatMap((step) =>
        ["the next save", "a reload"].map((when) => [step, when] as const),
      ),
    )(
      "keeps none of a lost %s that a change elsewhere spoils, on %s",
      async (step, when) => {
        const { net, store, fs, history, remote, filesNow } = await renamed();
        if (step === "redo") await history.undo();
        const state = filesNow();
        net.lose = "request";
        await expect(history[step]()).rejects.toThrow(TypeError);
        net.lose = null;
        await remote("z.hcl", "theirs");
        if (when === "a reload") {
          store.invalidate();
          expect(await fs.readFile("main.hcl")).toBe(state["main.hcl"]);
        }
        await fs.writeFile("notes.md", "n");
        expect(filesNow()).toEqual({
          ...state,
          "z.hcl": "theirs",
          "notes.md": "n",
        });
      },
    );

    it("keeps a lost undo together with changes elsewhere to other files", async () => {
      const { net, fs, history, remote, filesNow } = await renamed();
      net.lose = "request";
      await expect(history.undo()).rejects.toThrow(TypeError);
      net.lose = null;
      await remote("theirs.md", "t");
      await fs.writeFile("notes.md", "n");
      expect(filesNow()).toEqual({
        ...before,
        "theirs.md": "t",
        "notes.md": "n",
      });
    });

    it("keeps an undo that landed when one of its files changed after", async () => {
      const { net, fs, history, remote, filesNow } = await renamed();
      net.lose = "answer";
      await expect(history.undo()).rejects.toThrow(TypeError);
      net.lose = null;
      await remote("z.hcl", "theirs");
      await fs.writeFile("notes.md", "n");
      expect(filesNow()).toEqual({
        ...before,
        "z.hcl": "theirs",
        "notes.md": "n",
      });
    });

    it("takes a step whose save got no answer again", async () => {
      const { net, history, filesNow } = await renamed();
      net.lose = "request";
      await expect(history.undo()).rejects.toThrow(TypeError);
      expect(filesNow()).toEqual(after);
      net.lose = null;
      expect(await history.undo()).toBe(true);
      expect(filesNow()).toEqual(before);
      net.lose = "request";
      await expect(history.redo()).rejects.toThrow(TypeError);
      net.lose = null;
      expect(await history.redo()).toBe(true);
      expect(filesNow()).toEqual(after);
    });
  });

  it("does not replace a project someone else created at the same address", async () => {
    const server = makeFakeFolderServer();
    const store = tab(server);
    const mine = await store.createProject("Drone");
    const theirs = tab(server, "tab-b", "bob");
    const made = await theirs.createProject("Drone");
    await openProjectFs(theirs, made.id).writeFile("main.hcl", "theirs");
    server.locks.clear();
    await expect(
      openProjectFs(store, mine.id).writeFile("main.hcl", "mine"),
    ).rejects.toMatchObject({ status: 409 });
    expect(server.projects.get("drone")?.files.get("main.hcl")).toBe("theirs");
  });

  it("creates a project again when its first save never arrived", async () => {
    const server = makeFakeFolderServer();
    const { net, fetchImpl } = losing(server);
    const store = tab(server, "tab-a", "alice", fetchImpl);
    const project = await store.createProject("Drone");
    const fs = openProjectFs(store, project.id);
    net.lose = "request";
    await expect(fs.writeFile("main.hcl", "a")).rejects.toThrow(TypeError);
    net.lose = null;
    await fs.writeFile("b.md", "b");
    expect([...(server.projects.get("drone")?.files ?? [])]).toEqual([
      ["b.md", "b"],
      ["main.hcl", "a"],
    ]);
  });

  it("does not bring back a project deleted while a save had no answer", async () => {
    const server = makeFakeFolderServer();
    server.seed("drone", { "main.hcl": "a", "b.md": "b", "c.md": "c" });
    const { net, fetchImpl } = losing(server);
    const fs = openProjectFs(
      tab(server, "tab-a", "alice", fetchImpl),
      "local/drone",
    );
    await fs.readFile("main.hcl");
    net.lose = "request";
    await expect(fs.writeFile("main.hcl", "mine")).rejects.toThrow(TypeError);
    net.lose = null;
    server.projects.delete("drone");
    await expect(fs.writeFile("main.hcl", "mine 2")).rejects.toMatchObject({
      status: 409,
    });
    expect(server.projects.has("drone")).toBe(false);
  });

  describe("unsaved edits when another project took the address", () => {
    /** A tab whose edit of a new project or a saved one got no answer. */
    async function stranded(created: boolean) {
      const server = makeFakeFolderServer(true);
      const { net, fetchImpl } = losing(server);
      const rejected: RejectedDraft[] = [];
      const unsaved = new Set<string>();
      const store = new ServerProjectStore(BASE, {
        fetch: fetchImpl,
        headers: () => ({ "x-rhizome-tab": "tab-a" }),
        onRejected: (draft) => rejected.push(draft),
        onUnsaved: (id, waits) => {
          if (waits) unsaved.add(id);
          else unsaved.delete(id);
        },
      });
      const mine = await store.createProject("Drone");
      const fs = openProjectFs(store, mine.id);
      if (!created) await fs.writeFile("main.hcl", "a");
      const lose = async (how: "request" | "answer") => {
        net.lose = how;
        await expect(
          fs.writeFiles([
            ...(created ? [{ path: "main.hcl", content: "a" }] : []),
            { path: "notes.md", content: "mine" },
          ]),
        ).rejects.toThrow(TypeError);
        net.lose = null;
        server.locks.clear();
      };
      const theirs = tab(server, "tab-b", "bob");
      const filesNow = () =>
        Object.fromEntries(server.projects.get("drone")?.files ?? []);
      return { server, store, fs, theirs, rejected, unsaved, lose, filesNow };
    }
    const bobs = { "main.hcl": "bob's", "b.md": "b" };
    const entries = Object.entries(bobs).map(([path, content]) => ({
      path,
      content,
    }));

    it.each(
      ["renamed", "deleted", "deleted for good"].flatMap((gone) =>
        ["the next edit", "a reload"].map((when) => [gone, when] as const),
      ),
    )("hands them over when the old one was %s, on %s", async (gone, when) => {
      const { server, store, fs, theirs, rejected, unsaved, lose, filesNow } =
        await stranded(false);
      await lose("request");
      if (gone === "renamed") await theirs.renameProject("local/drone", "Quad");
      else server.projects.delete("drone");
      if (gone !== "deleted") {
        const made = await theirs.createProject("Drone");
        await openProjectFs(theirs, made.id).writeFiles(entries);
        server.locks.clear();
      }
      if (when === "a reload") {
        store.invalidate();
        await store.listNodes("local/drone");
      } else {
        await expect(fs.writeFile("c.md", "c")).rejects.toMatchObject({
          status: 409,
        });
      }
      expect(rejected).toEqual([
        {
          project: expect.objectContaining({ name: "Drone" }) as Project,
          files: [
            { path: "main.hcl", content: "a" },
            { path: "notes.md", content: "mine" },
          ],
        },
      ]);
      if (gone === "deleted") {
        expect(server.projects.has("drone")).toBe(false);
        await store.listNodes("local/drone");
        expect([...unsaved]).toEqual([]);
        return;
      }
      expect(filesNow()).toEqual(bobs);
      expect(await fs.readFile("main.hcl")).toBe("bob's");
      await fs.writeFile("b.md", "b2");
      expect(filesNow()).toEqual({ ...bobs, "b.md": "b2" });
      expect(rejected).toHaveLength(1);
    });

    it("hands them over when it is told that the project is gone", async () => {
      const { store, rejected, lose } = await stranded(false);
      await lose("request");
      store.evict("local/drone");
      expect(rejected).toHaveLength(1);
    });

    it("refuses an edit queued before it found that out", async () => {
      const { server, store, fs, theirs, lose, filesNow } =
        await stranded(false);
      await lose("request");
      server.projects.delete("drone");
      const made = await theirs.createProject("Drone");
      await openProjectFs(theirs, made.id).writeFiles(entries);
      server.locks.clear();
      const stale = [fs.writeFile("c.md", "c"), fs.writeFile("d.md", "d")];
      for (let i = 0; i < 3; i++) await Promise.resolve();
      store.invalidate();
      for (const edit of await Promise.allSettled(stale))
        expect(edit.status).toBe("rejected");
      expect(filesNow()).toEqual(bobs);
    });

    it.each(["bob's project", "the same files"])(
      "does not take someone else's new project for its own (%s)",
      async (kind) => {
        const { server, fs, theirs, rejected, lose, filesNow } =
          await stranded(true);
        await lose("request");
        const made = await theirs.createProject("Drone");
        const files =
          kind === "the same files"
            ? [
                { path: "main.hcl", content: "a" },
                { path: "notes.md", content: "mine" },
              ]
            : [{ path: "main.hcl", content: "bob's" }];
        await openProjectFs(theirs, made.id).writeFiles(files);
        server.locks.clear();
        const before = filesNow();
        await expect(fs.writeFile("c.md", "c")).rejects.toMatchObject({
          status: 409,
        });
        expect(filesNow()).toEqual(before);
        expect(rejected).toHaveLength(1);
      },
    );

    it.each(["listed", "not listed"])(
      "goes on with the project that was created first (%s before)",
      async (listing) => {
        const { store, fs, theirs, rejected, unsaved, filesNow } =
          await stranded(true);
        if (listing === "listed") await store.listProjects();
        const made = await theirs.createProject("Drone");
        await openProjectFs(theirs, made.id).writeFiles(entries);
        const refused = fs.writeFile("main.hcl", "mine");
        await expect(refused).rejects.toBeInstanceOf(DuplicateProjectError);
        await expect(refused).rejects.toMatchObject({ status: 409 });
        expect(rejected.map((draft) => draft.files)).toEqual([
          [{ path: "main.hcl", content: "mine" }],
        ]);
        expect([...unsaved]).toEqual([]);
        // What is there now is theirs, to read and to edit.
        expect(await fs.readFile("main.hcl")).toBe("bob's");
        expect((await store.listProjects()).map((p) => p.name)).toEqual([
          "drone",
        ]);
        expect(filesNow()).toEqual(bobs);
      },
    );

    it("keeps its edits when the address is refused without a project", async () => {
      const { server, fs, rejected, filesNow } = await stranded(true);
      server.locks.set("drone", { tab: "tab-b", name: "bob" });
      await expect(fs.writeFile("main.hcl", "mine")).rejects.toMatchObject({
        status: 409,
      });
      expect(await fs.readFile("main.hcl")).toBe("mine");
      server.locks.clear();
      await fs.writeFile("b.md", "b");
      expect(filesNow()).toEqual({ "main.hcl": "mine", "b.md": "b" });
      expect(rejected).toEqual([]);
    });

    it("takes a refusal of its own project's second try for a save", async () => {
      const { server, fs, rejected, lose, filesNow } = await stranded(true);
      await lose("request");
      // The request is sent twice on the way, and only the second answered.
      const own = server.fetch;
      let first = true;
      server.fetch = async (input, init) => {
        if (init?.method === "PUT" && first) {
          first = false;
          await own(input, init);
        }
        return own(input, init);
      };
      await fs.writeFile("main.hcl", "mine");
      expect(filesNow()).toEqual({ "main.hcl": "mine", "notes.md": "mine" });
      expect(rejected).toEqual([]);
    });

    it.each(["answer", "request"] as const)(
      "renames its new project wherever its first save got to (lost: the %s)",
      async (how) => {
        const { server, store, fs, rejected, lose } = await stranded(true);
        await lose(how);
        const rover = await store.renameProject("local/drone", "Rover");
        expect(rover).toMatchObject({ id: "local/rover", name: "Rover" });
        await openProjectFs(store, rover.id).writeFile("b.md", "b");
        expect([...server.projects.keys()]).toEqual(["rover"]);
        expect(
          Object.fromEntries(server.projects.get("rover")?.files ?? []),
        ).toEqual({ "main.hcl": "a", "b.md": "b", "notes.md": "mine" });
        expect((await store.listProjects()).map((p) => p.name)).toEqual([
          "Rover",
        ]);
        expect(await fs.readdir()).toEqual([]);
        expect(rejected).toEqual([]);
      },
    );

    it("does not rename someone else's project with its own", async () => {
      const { server, store, fs, theirs, rejected, lose } =
        await stranded(true);
      await lose("request");
      const made = await theirs.createProject("Drone");
      await openProjectFs(theirs, made.id).writeFiles(entries);
      server.locks.clear();
      await expect(
        store.renameProject("local/drone", "Rover"),
      ).rejects.toBeInstanceOf(DuplicateProjectError);
      expect([...server.projects.keys()]).toEqual(["drone"]);
      expect(rejected).toHaveLength(1);
      expect(await fs.readFile("main.hcl")).toBe("bob's");
    });

    it("does not rename while it cannot tell", async () => {
      const { server, store, fs, lose } = await stranded(true);
      await lose("answer");
      server.networkDown = true;
      await expect(store.renameProject("local/drone", "Rover")).rejects.toThrow(
        "no answer",
      );
      // Only what it is called: the address stays.
      expect(await store.renameProject("local/drone", "Drone!")).toMatchObject({
        id: "local/drone",
      });
      server.networkDown = false;
      await fs.writeFile("b.md", "b");
      expect([...server.projects.keys()]).toEqual(["drone"]);
    });

    it.each(["mine", "theirs"])(
      "deletes a project whose first save got no answer when it is there (%s)",
      async (whose) => {
        const { server, store, theirs, lose } = await stranded(true);
        await lose(whose === "mine" ? "answer" : "request");
        if (whose === "theirs") {
          const made = await theirs.createProject("Drone");
          await openProjectFs(theirs, made.id).writeFiles(entries);
          server.locks.clear();
        }
        server.networkDown = true;
        await expect(store.deleteProject("local/drone")).rejects.toThrow();
        server.networkDown = false;
        await store.deleteProject("local/drone");
        expect(server.projects.has("drone")).toBe(whose === "theirs");
      },
    );

    describe("giving up on a new project", () => {
      it("leaves someone else's alone", async () => {
        const { server, store, fs, theirs } = await stranded(true);
        const made = await theirs.createProject("Drone");
        await openProjectFs(theirs, made.id).writeFiles(entries);
        server.locks.clear();
        await expect(fs.writeFile("main.hcl", "mine")).rejects.toThrow();
        await store.abandonProject(made.id);
        expect(server.projects.has("drone")).toBe(true);
      });

      it("leaves someone else's alone after a save without an answer", async () => {
        const { server, store, theirs, lose } = await stranded(true);
        await lose("request");
        const made = await theirs.createProject("Drone");
        await openProjectFs(theirs, made.id).writeFiles(entries);
        server.locks.clear();
        await store.abandonProject(made.id);
        expect(server.projects.has("drone")).toBe(true);
      });

      it("takes back its own, also when the save had no answer", async () => {
        const { server, store } = await stranded(true);
        const { net, fetchImpl } = losing(server);
        const own = tab(server, "tab-a", "alice", fetchImpl);
        const made = await own.createProject("Rover");
        net.lose = "answer";
        await expect(
          openProjectFs(own, made.id).writeFile("main.hcl", "a"),
        ).rejects.toThrow(TypeError);
        expect(server.projects.has("rover")).toBe(true);
        net.lose = null;
        await own.abandonProject(made.id);
        expect(server.projects.has("rover")).toBe(false);
        await own.createProject("Rover");
        await store.abandonProject("local/drone");
        expect(await store.listProjects()).toEqual([]);
      });
    });

    it("knows its own new project, also after someone edited it", async () => {
      const { server, theirs, rejected } = await stranded(true);
      const { net, fetchImpl } = losing(server);
      const own = tab(server, "tab-a", "alice", fetchImpl);
      const made = await own.createProject("Rover");
      const rover = openProjectFs(own, made.id);
      net.lose = "answer";
      await expect(
        rover.writeFiles([{ path: "main.hcl", content: "a" }]),
      ).rejects.toThrow(TypeError);
      net.lose = null;
      server.locks.clear();
      await openProjectFs(theirs, made.id).writeFile("b.md", "bob's");
      server.locks.clear();
      await rover.writeFile("c.md", "c");
      expect(
        Object.fromEntries(server.projects.get("rover")?.files ?? []),
      ).toEqual({ "main.hcl": "a", "b.md": "bob's", "c.md": "c" });
      expect(rejected).toEqual([]);
    });
  });

  describe("when an answer breaks off after its 200", () => {
    afterEach(() => {
      page.unloading = false;
    });

    /** A tab whose answers to `net.cut` requests stop half way. */
    function cutting(server: FakeFolderServer) {
      const net = { cut: null as string | null };
      const store = tab(server, "tab-a", "alice", async (input, init) => {
        const answer = await server.fetch(input, init);
        if (net.cut === null || (init?.method ?? "GET") !== net.cut)
          return answer;
        const text = await answer.text();
        const half = new TextEncoder().encode(text.slice(0, text.length / 2));
        let sentHalf = false;
        const body = new ReadableStream({
          pull(controller) {
            if (sentHalf) controller.error(new TypeError("network error"));
            else controller.enqueue(half);
            sentHalf = true;
          },
        });
        return new Response(body, { status: answer.status });
      });
      return { net, store, fs: openProjectFs(store, "local/drone") };
    }

    const FILES = { "main.hcl": "a", "b.md": "b", "c.md": "c" };
    const filesOn = (server: FakeFolderServer) =>
      Object.fromEntries(server.projects.get("drone")?.files ?? []);

    it("does not take a project for an empty one", async () => {
      const server = makeFakeFolderServer();
      server.seed("drone", FILES);
      const { net, store, fs } = cutting(server);
      net.cut = "GET";
      await expect(store.listProjects()).rejects.toThrow("incomplete");
      await expect(fs.readFile("main.hcl")).rejects.toThrow("incomplete");
      await expect(fs.writeFile("new.md", "n")).rejects.toThrow("incomplete");
      page.unloading = true;
      await expect(fs.writeFile("new.md", "n")).rejects.toThrow("incomplete");
      expect(filesOn(server)).toEqual(FILES);

      page.unloading = false;
      net.cut = null;
      await fs.writeFile("new.md", "n");
      expect(filesOn(server)).toEqual({ ...FILES, "new.md": "n" });
    });

    it("does not take an answer that is not a project's files for one", async () => {
      const file = { path: "main.hcl", content: "a" };
      for (const body of [
        null,
        { version: "v1" },
        { files: [file] },
        { version: "v1", files: [file, { path: 1 }] },
        { version: "v1", files: [{ path: "main.hcl", content: 1 }] },
      ]) {
        const store = new ServerProjectStore(BASE, {
          fetch: () => Promise.resolve(Response.json(body)),
        });
        await expect(store.listNodes("local/drone")).rejects.toThrow(
          "incomplete",
        );
      }
    });

    it.each([
      ["PATCH", "b2"],
      ["PUT", null],
    ])(
      "treats a %s whose answer is cut as a save without an answer",
      async (method, b) => {
        const server = makeFakeFolderServer();
        server.seed("drone", FILES);
        const { net, store, fs } = cutting(server);
        const unsaved = vi.fn();
        Object.assign(store, { onUnsaved: unsaved });
        await fs.readFile("main.hcl");
        net.cut = method;
        const save = b === null ? fs.mkdir("docs") : fs.writeFile("b.md", b);
        await expect(save).rejects.toThrow("incomplete");
        expect(unsaved).toHaveBeenLastCalledWith("local/drone", true);
        expect(store.version("local/drone")).toBe("v1");
        net.cut = null;

        // Someone else adds to the project before this tab saves again.
        server.locks.clear();
        await openProjectFs(tab(server, "tab-b"), "local/drone").writeFile(
          "theirs.md",
          "t",
        );
        server.locks.clear();
        await fs.writeFile("c.md", "c2");
        expect(unsaved).toHaveBeenLastCalledWith("local/drone", false);
        expect(filesOn(server)).toMatchObject({
          "main.hcl": "a",
          "b.md": b ?? "b",
          "c.md": "c2",
          "theirs.md": "t",
        });
      },
    );

    it("does not overwrite the project when the page closes after it", async () => {
      const server = makeFakeFolderServer();
      server.seed("drone", FILES);
      const { net, fs } = cutting(server);
      await fs.readFile("main.hcl");
      net.cut = "PATCH";
      await expect(fs.writeFile("b.md", "b2")).rejects.toThrow("incomplete");
      net.cut = null;
      page.unloading = true;
      await fs.writeFile("c.md", "c2");
      expect(filesOn(server)).toEqual({ ...FILES, "b.md": "b2", "c.md": "c2" });
      const last = JSON.parse(server.calls.at(-1)?.body ?? "{}") as object;
      expect(last).toMatchObject({ base_revision: "v1", in_flight: true });
    });
  });

  describe("while the page is closing", () => {
    afterEach(() => {
      page.unloading = false;
    });

    /** A store whose first save is held back until `land` is called. */
    function held(server: FakeFolderServer) {
      let land: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        land = resolve;
      });
      let first = true;
      const fetchImpl: FakeFolderServer["fetch"] = async (input, init) => {
        if ((init?.method ?? "GET") !== "GET" && first) {
          first = false;
          const answer = await server.fetch(input, init);
          await gate; // landed, but the page has no answer yet
          return answer;
        }
        return server.fetch(input, init);
      };
      const store = tab(server, "tab-a", "alice", fetchImpl);
      return { land, fs: openProjectFs(store, "local/drone") };
    }

    it("saves on top of its own save in flight", async () => {
      const server = makeFakeFolderServer();
      server.seed("drone", { "main.hcl": "a", "b.md": "b", "c.md": "c" });
      const { land, fs } = held(server);
      await fs.readFile("main.hcl");
      const inFlight = fs.writeFile("main.hcl", "a2");
      await vi.waitFor(() => {
        expect(server.projects.get("drone")?.files.get("main.hcl")).toBe("a2");
      });
      page.unloading = true;
      // One edit undoes the save in flight, the other is new.
      await fs.writeFile("main.hcl", "a");
      await fs.writeFile("b.md", "b2");
      land();
      await inFlight;
      const files = server.projects.get("drone")?.files;
      expect(files?.get("main.hcl")).toBe("a");
      expect(files?.get("b.md")).toBe("b2");
      const saves = server.calls.filter((call) => call.method !== "GET");
      expect(JSON.parse(saves[1]?.body ?? "{}")).toEqual({
        base_revision: "v1",
        in_flight: true,
        changes: { "main.hcl": "a" },
      });
    });

    it("does not save over someone else's edit", async () => {
      const server = makeFakeFolderServer();
      server.seed("drone", { "main.hcl": "a", "b.md": "b", "c.md": "c" });
      const fs = openProjectFs(tab(server), "local/drone");
      await fs.readFile("main.hcl");
      const other = openProjectFs(tab(server, "tab-b", "bob"), "local/drone");
      await other.writeFile("main.hcl", "theirs");
      server.locks.delete("drone");
      page.unloading = true;
      await expect(fs.writeFile("main.hcl", "mine")).rejects.toMatchObject({
        status: 409,
      });
      expect(server.projects.get("drone")?.files.get("main.hcl")).toBe(
        "theirs",
      );
    });
  });

  it("does not save over an edit made after renaming the project", async () => {
    const server = makeFakeFolderServer();
    server.seed("drone", { "main.hcl": "a", "b.md": "b", "c.md": "c" });
    const store = tab(server);
    await store.listNodes("local/drone");
    await store.renameProject("local/drone", "Quad");
    const other = openProjectFs(tab(server, "tab-b", "bob"), "local/quad");
    await other.writeFile("main.hcl", "theirs");
    server.locks.delete("quad");
    const fs = openProjectFs(store, "local/quad");
    await expect(fs.writeFile("main.hcl", "mine")).rejects.toMatchObject({
      status: 409,
    });
    expect(await fs.readFile("main.hcl")).toBe("theirs");
  });

  it("does not bring back a project deleted before a queued save", async () => {
    const server = makeFakeFolderServer();
    server.seed("drone", { "main.hcl": "a", "b.md": "b", "c.md": "c" });
    const fs = openProjectFs(tab(server), "local/drone");
    await fs.readFile("main.hcl");
    server.projects.delete("drone");
    const saves = [fs.writeFile("main.hcl", "1"), fs.writeFile("b.md", "2")];
    for (const save of saves)
      await expect(save).rejects.toMatchObject({ status: 409 });
    expect(server.projects.has("drone")).toBe(false);
  });

  it("tells the server what each save did", async () => {
    const server = makeFakeFolderServer();
    server.seed("drone", { "main.hcl": "a", "views/a.hcl": "" });
    const store = tab(server);
    const fs = openProjectFs(store, "local/drone");
    await withSaveLabel("Rename view", () =>
      fs.rename("views/a.hcl", "views/b.hcl"),
    );
    await fs.writeFile("main.hcl", "b");
    const saves = server.calls.filter(
      (call) => call.method !== "GET" && call.url.endsWith("/files"),
    );
    expect(saves.map((save) => save.method)).toEqual(["PUT", "PATCH"]);
    const hints = saves.map(
      (put) => (JSON.parse(put.body ?? "{}") as { hints?: unknown }).hints,
    );
    expect(hints).toEqual([
      { label: "Rename view", moved: { "views/a.hcl": "views/b.hcl" } },
      undefined,
    ]);
  });

  it("refuses an address the server already holds", async () => {
    const server = makeFakeFolderServer();
    server.seed("drone-system", { "main.hcl": "" });
    const store = tab(server);
    await expect(store.createProject("drone system!")).rejects.toThrow(
      DuplicateProjectError,
    );
    await expect(store.createProject("drone system!")).rejects.toThrow(
      /drone-system/,
    );
    await expect(store.createProject("???")).rejects.toThrow(
      InvalidProjectNameError,
    );
  });

  it("refuses an address a project in the trash holds", async () => {
    const server = makeFakeFolderServer();
    server.seed("drone", { "main.hcl": "" });
    // Database mode answers 410 for a project in the trash, and 409
    // `{ exists, inTrash }` when a rename lands on one.
    const store = tab(server, "tab-a", "alice", (input, init) => {
      const url = input instanceof Request ? input.url : input.toString();
      if (
        url.endsWith("/api/projects/local/old") &&
        init?.method === undefined
      ) {
        return Promise.resolve(
          new Response(JSON.stringify({ inTrash: true }), { status: 410 }),
        );
      }
      if (init?.method === "PATCH") {
        return Promise.resolve(
          new Response(JSON.stringify({ exists: "local/old", inTrash: true }), {
            status: 409,
          }),
        );
      }
      return server.fetch(input, init);
    });
    await expect(store.createProject("Old")).rejects.toThrow(
      TrashedProjectError,
    );
    await expect(store.renameProject("local/drone", "Old")).rejects.toThrow(
      /in the trash/,
    );
  });

  it("follows a moved project only to read it, and reuses its old address", async () => {
    const server = makeFakeFolderServer();
    server.seed("drone", { "main.hcl": 'system "d" {}\n' });
    // Database mode answers reads of a renamed project's old address with
    // 308; a browser following it reads the project at its new address.
    let moved = false;
    const fetchImpl: FakeFolderServer["fetch"] = (input, init) => {
      const url = input instanceof Request ? input.url : input.toString();
      const reading = (init?.method ?? "GET") === "GET";
      if (!moved || !reading || !url.includes("/local/drone")) {
        return server.fetch(input, init);
      }
      if (init?.redirect === "manual") {
        return Promise.resolve(new Response(null, { status: 308 }));
      }
      return server.fetch(url.replace("/local/drone", "/local/quad"), init);
    };
    const open = tab(server, "tab-a", "alice", fetchImpl);
    expect(await open.listNodes("local/drone")).not.toEqual([]);
    await open.renameProject("local/drone", "Quad");
    moved = true;

    // A tab that still reads the old address sees nothing there …
    const stale = tab(server, "tab-b", "bob", fetchImpl);
    expect(await stale.listNodes("local/drone")).toEqual([]);
    // … and a project created there takes the address over.
    const created = await stale.createProject("Drone");
    expect(created.id).toBe("local/drone");
    await stale.createFile("local/drone", null, "main.hcl", "x");
    expect(server.calls.at(-1)?.method).toBe("PUT");
  });

  it("tells whether the last edits were saved", async () => {
    const server = makeFakeFolderServer();
    server.seed("drone", { "main.hcl": "one" });
    let answer: (() => Promise<Response>) | null = null;
    const heard: boolean[] = [];
    const store = new ServerProjectStore(BASE, {
      fetch: (input, init) => {
        const saving = ["PUT", "PATCH"].includes(init?.method ?? "");
        return answer !== null && saving ? answer() : server.fetch(input, init);
      },
      headers: () => ({ "x-rhizome-tab": "tab-a" }),
      onUnsaved: (_, unsaved) => heard.push(unsaved),
    });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const fs = openProjectFs(store, "local/drone");
    const latest = () => heard.at(-1);
    await fs.writeFile("main.hcl", "two");
    expect(latest()).toBe(false);

    // No answer: kept here, and saved with the next edit.
    answer = () => Promise.reject(new TypeError("offline"));
    await expect(fs.writeFile("main.hcl", "three")).rejects.toThrow("offline");
    expect(latest()).toBe(true);
    answer = null;
    await fs.writeFile("main.hcl", "four");
    expect(latest()).toBe(false);

    // A server error: reading the project again does not save the edit.
    answer = () => Promise.resolve(new Response("{}", { status: 500 }));
    await expect(fs.writeFile("main.hcl", "five")).rejects.toThrow("500");
    await fs.readFile("main.hcl");
    expect(latest()).toBe(true);
    answer = null;
    await fs.writeFile("main.hcl", "six");
    expect(latest()).toBe(false);

    // Refused: the edit is dropped once the project is read again.
    answer = () => Promise.resolve(new Response("{}", { status: 409 }));
    await expect(fs.writeFile("main.hcl", "seven")).rejects.toThrow("409");
    expect(latest()).toBe(true);
    await fs.readFile("main.hcl");
    expect(latest()).toBe(false);
  });

  it("shows the moved project's files at its new address, not what was cached there", async () => {
    const server = makeFakeFolderServer();
    server.seed("drone", { "main.hcl": "drone" });
    server.seed("quad", { "main.hcl": "old quad" });
    const store = tab(server);
    const other = tab(server, "tab-b", "bob");
    const main = async (id: string) =>
      openProjectFs(store, id)
        .readFile("main.hcl")
        .catch(() => null);
    expect(await main("local/quad")).toBe("old quad");
    expect(await main("local/drone")).toBe("drone");
    expect(await store.listProjects()).toHaveLength(2);

    await other.deleteProject("local/quad");
    await other.renameProject("local/drone", "Quad");
    store.evict("local/drone", "local/quad");
    expect(await main("local/quad")).toBe("drone");
    expect(await main("local/drone")).toBeNull();
    expect((await store.listProjects()).map((p) => p.id)).toEqual([
      "local/quad",
    ]);
  });

  it("takes edits without an answer along to the new address", async () => {
    const server = makeFakeFolderServer();
    server.seed("drone", { "main.hcl": "drone" });
    let down = false;
    const store = tab(server, "tab-a", "alice", (input, init) =>
      down
        ? Promise.reject(new TypeError("offline"))
        : server.fetch(input, init),
    );
    const fs = openProjectFs(store, "local/drone");
    await fs.readFile("main.hcl");
    down = true;
    await expect(fs.writeFile("main.hcl", "mine")).rejects.toThrow("offline");
    down = false;
    await tab(server, "tab-b", "bob").renameProject("local/drone", "Quad");
    store.evict("local/drone", "local/quad");
    expect(await openProjectFs(store, "local/quad").readFile("main.hcl")).toBe(
      "mine",
    );
  });

  it("forgets a project that was deleted or taken away, also when it named it", async () => {
    const server = makeFakeFolderServer();
    const store = tab(server);
    const project = await store.createProject("Drone");
    const fs = openProjectFs(store, project.id);
    // Not on the server yet: nobody else can have deleted it.
    store.evict(project.id);
    expect(await store.listProjects()).toHaveLength(1);
    await fs.writeFile("main.hcl", "x");
    server.locks.clear();
    await tab(server, "tab-b", "bob").deleteProject(project.id);

    store.evict(project.id);
    await expect(fs.readFile("main.hcl")).rejects.toThrow("ENOENT");
    expect(await store.listProjects()).toEqual([]);
  });

  it("drops projects others deleted when it reads the list again", async () => {
    const server = makeFakeFolderServer();
    server.seed("apollo", { "main.hcl": "a" });
    let down = false;
    const store = tab(server, "tab-a", "alice", (input, init) =>
      down
        ? Promise.reject(new TypeError("offline"))
        : server.fetch(input, init),
    );
    const made = await store.createProject("Drone System");
    await openProjectFs(store, made.id).writeFile("main.hcl", "x");
    await store.refreshList();
    // Still under the name typed here.
    expect((await store.listProjects()).map((p) => p.name)).toEqual([
      "apollo",
      "Drone System",
    ]);

    server.locks.clear();
    const other = tab(server, "tab-b", "bob");
    await other.deleteProject(made.id);
    await other.deleteProject("local/apollo");
    down = true;
    await store.refreshList();
    expect(await store.listProjects()).toHaveLength(2);
    down = false;
    await store.refreshList();
    expect(await store.listProjects()).toEqual([]);
  });

  it("keeps the name a new project was given, which the server does not store", async () => {
    const server = makeFakeFolderServer();
    const store = new ServerProjectStore(BASE, {
      fetch: server.fetch,
      namespace: () => Promise.resolve("local"),
    });
    const project = await store.createProject("My drone");
    await openProjectFs(store, project.id).writeFile("main.hcl", "x");
    for (const read of [
      () => store.listProjects(),
      () => store.refreshList().then(() => store.listProjects()),
    ])
      expect((await read()).map((p) => p.name)).toEqual(["My drone"]);
  });

  it("refuses to save a project that moved away while it was open", async () => {
    const server = makeFakeFolderServer();
    server.seed("drone", { "main.hcl": 'system "d" {}\n' });
    const store = tab(server);
    const nodes = await store.listNodes("local/drone");
    const main = nodes.find((node) => node.name === "main.hcl");
    await tab(server, "tab-b", "bob").renameProject("local/drone", "Quad");
    // The save is based on what used to be at the address, so it does not
    // start a new project there.
    await expect(
      store.updateFileContent("local/drone", main?.id ?? "", "x"),
    ).rejects.toMatchObject({ status: 409 });
    expect(server.projects.has("drone")).toBe(false);
  });

  it("renames with one PATCH: the server moves the project, files and all", async () => {
    const server = makeFakeFolderServer();
    server.seed("old-name", { "main.hcl": "system {}", docs: null });
    const store = tab(server);
    await store.listNodes("local/old-name");
    server.calls.length = 0;

    const renamed = await store.renameProject("local/old-name", "Drone System");
    expect(renamed).toMatchObject({
      id: "local/drone-system",
      name: "Drone System",
    });
    expect(sent(server)).toEqual(["PATCH /api/projects/local/old-name"]);
    expect(JSON.parse(server.calls[0]?.body ?? "{}")).toEqual({
      name: "Drone System",
    });
    expect([...server.projects.keys()]).toEqual(["drone-system"]);

    // The loaded files moved along without another request.
    const nodes = await store.listNodes(renamed.id);
    expect(nodes.map((n) => n.name).sort()).toEqual(["docs", "main.hcl"]);
    expect(nodes.every((n) => n.projectId === renamed.id)).toBe(true);
    expect(sent(server)).toHaveLength(1);
    expect((await store.listProjects()).map((p) => [p.id, p.name])).toEqual([
      ["local/drone-system", "Drone System"],
    ]);
    // The old address is gone.
    expect(await store.listNodes("local/old-name")).toEqual([]);
  });

  it("turns rename refusals into the errors the UI knows", async () => {
    const server = makeFakeFolderServer();
    server.seed("apollo", { "main.hcl": "" });
    server.seed("drone", { "main.hcl": "" });
    const store = tab(server);
    await expect(store.renameProject("local/drone", "Apollo!")).rejects.toThrow(
      DuplicateProjectError,
    );
    await expect(store.renameProject("local/drone", "***")).rejects.toThrow(
      InvalidProjectNameError,
    );
    await expect(
      store.renameProject("local/nowhere", "Elsewhere"),
    ).rejects.toThrow(/No project/);
    // Someone else holds the project: refused with the lock's status.
    server.locks.set("drone", { tab: "tab-b", name: "bob" });
    await expect(
      store.renameProject("local/drone", "Quadcopter"),
    ).rejects.toMatchObject({ status: 409 });
    expect([...server.projects.keys()].sort()).toEqual(["apollo", "drone"]);
  });

  it("deletes with one DELETE", async () => {
    const server = makeFakeFolderServer();
    server.seed("drone", { "main.hcl": "" });
    const store = tab(server);
    await store.deleteProject("local/drone");
    expect(sent(server)).toEqual(["DELETE /api/projects/local/drone"]);
    expect(server.projects.size).toBe(0);
    expect(await store.listProjects()).toEqual([]);
    await expect(store.deleteProject("local/drone")).rejects.toThrow(
      /No project/,
    );
  });

  it("forgets a project created here and never saved without a request", async () => {
    const server = makeFakeFolderServer();
    const store = tab(server);
    const project = await store.createProject("Scratch");
    server.calls.length = 0;
    await store.deleteProject(project.id);
    expect(server.calls).toEqual([]);
    expect(await store.listProjects()).toEqual([]);
  });

  it("refuses the whole mutation while another tab holds the project", async () => {
    const server = makeFakeFolderServer();
    server.seed("drone", { "main.hcl": "system {}" });
    server.locks.set("drone", { tab: "tab-b", name: "bob" });
    const store = tab(server);
    const fs = openProjectFs(store, "local/drone");
    await expect(fs.writeFile("main.hcl", "mine")).rejects.toThrow(/409/);
    // The snapshot was dropped: the next read is the server's truth.
    expect(await fs.readFile("main.hcl")).toBe("system {}");
  });

  it("tells two tabs of one person apart: the second writer is refused, then follows", async () => {
    const server = makeFakeFolderServer();
    // Same display name, different tabs.
    const first = tab(server, "tab-a", "alice");
    const second = tab(server, "tab-b", "alice");
    const project = await first.createProject("drone");
    await first.createFile(project.id, null, "main.hcl", "system {}");

    await expect(
      second.createFile(project.id, null, "other.hcl", "other {}"),
    ).rejects.toThrow(/409/);
    expect(await second.listNodes(project.id)).toHaveLength(1);
  });

  it("never touches projects the mutation did not change", async () => {
    const server = makeFakeFolderServer();
    server.seed("apollo", { "main.hcl": 'system "a" {}\n' });
    server.seed("drone", { "main.hcl": 'system "d" {}\n' });
    const store = tab(server);
    await openProjectFs(store, "local/drone").writeFile(
      "main.hcl",
      'system "d2" {}\n',
    );
    expect(sent(server).every((call) => !call.includes("apollo"))).toBe(true);
    expect(server.projects.get("apollo")?.version).toBe(1);
  });

  it("keeps the snapshot when a write dies in transit, and saves it next time", async () => {
    const server = makeFakeFolderServer();
    server.seed("drone", { "main.hcl": "a" });
    let offline = false;
    const store = tab(server, "tab-a", "alice", (input, init) =>
      offline
        ? Promise.reject(new TypeError("Failed to fetch"))
        : server.fetch(input, init),
    );
    const fs = openProjectFs(store, "local/drone");
    await fs.readFile("main.hcl");
    offline = true;
    await expect(fs.writeFile("main.hcl", "b")).rejects.toThrow(TypeError);
    offline = false;
    // The unsent edit is still there, and goes out with the next one.
    expect(await fs.readFile("main.hcl")).toBe("b");
    await fs.writeFile("other.md", "c");
    const files = server.projects.get("drone")?.files;
    expect(files?.get("main.hcl")).toBe("b");
    expect(files?.get("other.md")).toBe("c");
  });

  it("persists across stores, as across tabs and reloads", async () => {
    const server = makeFakeFolderServer();
    const first = tab(server);
    const project = await first.createProject("drone");
    await first.createFile(project.id, null, "main.hcl", "component a {}");

    const second = tab(server, "tab-b", "bob");
    const projects = await second.listProjects();
    expect(projects.map((p) => p.id)).toEqual(["local/drone"]);
    const nodes = await second.listNodes("local/drone");
    expect(nodes.map((n) => n.name)).toEqual(["main.hcl"]);
  });

  it("sends only the files that changed, and the whole tree when that is smaller", async () => {
    const server = makeFakeFolderServer();
    server.seed("drone", {
      "main.hcl": "system {}",
      views: null,
      "views/a.hcl": "a",
      "views/b.hcl": "b",
    });
    const store = tab(server);
    const fs = openProjectFs(store, "local/drone");
    await fs.writeFile("views/a.hcl", "a2");
    await fs.rm("views/b.hcl");
    // A new directory, or most files changing, is a whole-tree save.
    await fs.writeFiles([
      { path: "docs" },
      { path: "docs/note.md", content: "hi" },
    ]);
    const saves = server.calls.filter((call) => call.method !== "GET");
    expect(
      saves.map((call) => [
        call.method,
        JSON.parse(call.body ?? "{}") as unknown,
      ]),
    ).toEqual([
      ["PATCH", { base_revision: "v1", changes: { "views/a.hcl": "a2" } }],
      ["PATCH", { base_revision: "v2", changes: { "views/b.hcl": null } }],
      [
        "PUT",
        {
          base_revision: "v3",
          files: [
            { path: "docs" },
            { path: "docs/note.md", content: "hi" },
            { path: "main.hcl", content: "system {}" },
            { path: "views" },
            { path: "views/a.hcl", content: "a2" },
          ],
        },
      ],
    ]);
    expect(
      [...(server.projects.get("drone")?.files.keys() ?? [])].sort(),
    ).toEqual(["docs", "docs/note.md", "main.hcl", "views", "views/a.hcl"]);
  });

  it("saves the whole tree when the server refuses a patch", async () => {
    const server = makeFakeFolderServer();
    server.seed("drone", { "main.hcl": "m", "a.md": "a", "b.md": "b" });
    const fs = openProjectFs(tab(server), "local/drone");
    expect(await fs.readFile("a.md")).toBe("a");
    // Without `main.hcl` the server no longer lists the project, and only a
    // whole-tree save may make it one again.
    server.projects.get("drone")?.files.delete("main.hcl");
    await fs.writeFile("a.md", "z");
    expect(
      server.calls
        .filter((call) => call.method !== "GET")
        .map((call) => call.method),
    ).toEqual(["PATCH", "PUT"]);
    expect(server.projects.get("drone")?.files.get("a.md")).toBe("z");
  });

  it("reloads only the files another tab's save named", async () => {
    const server = makeFakeFolderServer();
    server.seed("drone", {
      "main.hcl": "system {}",
      views: null,
      "views/a.hcl": "a",
      "views/b.hcl": "b",
    });
    const writer = tab(server, "tab-a");
    const follower = tab(server, "tab-b");
    const fs = openProjectFs(follower, "local/drone");
    expect(await fs.readFile("views/a.hcl")).toBe("a");
    const writing = openProjectFs(writer, "local/drone");
    await writing.writeFile("views/a.hcl", "a2");
    await writing.rm("views/b.hcl");

    // Two saves, announced one after the other, before the reload.
    follower.noteSaved("local/drone", {
      version: "v2",
      previous: "v1",
      paths: ["views/a.hcl"],
    });
    follower.noteSaved("local/drone", {
      version: "v3",
      previous: "v2",
      paths: ["views/b.hcl"],
    });
    server.calls.length = 0;
    follower.invalidate();
    expect(await fs.readFile("views/a.hcl")).toBe("a2");
    expect(await fs.readFile("main.hcl")).toBe("system {}");
    await expect(fs.readFile("views/b.hcl")).rejects.toThrow();
    expect(sent(server)).toEqual([
      `GET /api/projects/local/drone/files?path=views%2Fa.hcl&path=views%2Fb.hcl`,
    ]);
    // The patched snapshot is the next save's base.
    server.locks.clear();
    await fs.writeFile("main.hcl", "system { }");
    expect(server.projects.get("drone")?.version).toBe(4);
  });

  it("syncs files of any name through partial saves and reloads", async () => {
    const server = makeFakeFolderServer();
    server.seed("drone", { "main.hcl": "m", "a.md": "a", "b.md": "b" });
    const odd = [
      "__proto__",
      "constructor",
      "two\nlines.md",
      "two",
      "lines.md",
      'q"uo,te [é] #?&%.md',
    ];
    const writer = openProjectFs(tab(server, "tab-a"), "local/drone");
    const store = tab(server, "tab-b");
    const follower = openProjectFs(store, "local/drone");
    await follower.readFile("a.md");
    await writer.readFile("a.md");
    const onServer = () =>
      [...(server.projects.get("drone")?.files ?? [])].sort();
    /** What the follower holds after it reloads just `path`. */
    const followed = async (path: string) => {
      const version = server.projects.get("drone")?.version ?? 0;
      store.noteSaved("local/drone", {
        version: `v${String(version)}`,
        previous: `v${String(version - 1)}`,
        paths: [path],
      });
      server.calls.length = 0;
      store.invalidate();
      const nodes = await store.listNodes("local/drone");
      expect(sent(server)).toEqual([
        `GET /api/projects/local/drone/files?path=${encodeURIComponent(path)}`,
      ]);
      return nodes
        .map((node) => [node.name, node.kind === "file" ? node.content : null])
        .sort();
    };
    for (const step of ["created", "edited", null]) {
      for (const path of odd) {
        server.calls.length = 0;
        if (step === null) await writer.rm(path);
        else await writer.writeFile(path, `${step} ${path}`);
        expect(server.calls.at(-1)?.method).toBe("PATCH");
        expect(server.projects.get("drone")?.files.get(path)).toBe(
          step === null ? undefined : `${step} ${path}`,
        );
        expect(await followed(path)).toEqual(onServer());
      }
    }
  });

  it("holds after a partial reload what a full one gives", async () => {
    const server = makeFakeFolderServer();
    server.seed("drone", {
      "main.hcl": "system {}",
      // The server lists every folder, also one its last file has left.
      docs: null,
      "docs/imu.md": "imu",
      views: null,
      "views/deep": null,
      "views/deep/er": null,
      "views/deep/er/a.hcl": "a",
      "views/deep/b.hcl": "b",
    });
    const follower = tab(server, "tab-b");
    await follower.listNodes("local/drone");
    /** The nodes a tab holds, by path: all but the ids it makes up. */
    const held = async (store: ServerProjectStore) => {
      const nodes = await store.listNodes("local/drone");
      const paths = nodePaths("local/drone", nodes);
      expect(paths.size).toBe(nodes.length);
      return new Map(
        nodes.map(({ id, parentId, ...node }) => [
          paths.get(id),
          { ...node, parent: parentId === null ? null : paths.get(parentId) },
        ]),
      );
    };
    // An edit, additions in folders that are new, and deletions, one of which
    // leaves its folder empty.
    const steps: Record<string, string | null>[] = [
      { "views/deep/er/a.hcl": "a2" },
      { "views/new/er/c.hcl": "c", "top.md": "top" },
      { "docs/imu.md": null },
      { "views/deep/b.hcl": null, "views/deep/er/a.hcl": "a3" },
    ];
    for (const [index, changes] of steps.entries()) {
      const saved = await server.fetch("/api/projects/local/drone/files", {
        method: "PATCH",
        headers: { "x-rhizome-tab": "tab-a" },
        body: JSON.stringify({ changes }),
      });
      expect(saved.ok).toBe(true);
      follower.noteSaved("local/drone", {
        version: `v${String(index + 2)}`,
        previous: `v${String(index + 1)}`,
        paths: Object.keys(changes),
      });
      server.calls.length = 0;
      follower.invalidate();
      const partial = await held(follower);
      expect(sent(server)).toEqual([
        expect.stringContaining("/api/projects/local/drone/files?path="),
      ]);
      expect(partial).toEqual(await held(tab(server, "tab-c")));
    }
  });

  it("reads the whole project when an answer leaves a file out", async () => {
    const server = makeFakeFolderServer();
    server.seed("drone", { "main.hcl": "m", "a.md": "a", "b.md": "b" });
    const store = tab(server, "tab-b", "bob", async (input, init) => {
      const response = await server.fetch(input, init);
      if (!(input as string).includes("?path=")) return response;
      const body = (await response.json()) as object;
      return Response.json({ ...body, files: [], missing: [] });
    });
    const fs = openProjectFs(store, "local/drone");
    expect(await fs.readFile("a.md")).toBe("a");
    await openProjectFs(tab(server), "local/drone").writeFile("a.md", "a2");
    store.noteSaved("local/drone", {
      version: "v2",
      previous: "v1",
      paths: ["a.md"],
    });
    store.invalidate();
    expect(await fs.readFile("a.md")).toBe("a2");
  });

  it("reloads the whole tree when a save it was not told about came between", async () => {
    const server = makeFakeFolderServer();
    server.seed("drone", { "main.hcl": "a", "b.md": "b", "c.md": "c" });
    const follower = tab(server, "tab-b");
    const fs = openProjectFs(follower, "local/drone");
    expect(await fs.readFile("b.md")).toBe("b");
    const writing = openProjectFs(tab(server, "tab-a"), "local/drone");
    await writing.writeFile("b.md", "b2");
    await writing.writeFile("c.md", "c2");
    // Only the second save reached this tab.
    follower.noteSaved("local/drone", {
      version: "v3",
      previous: "v2",
      paths: ["c.md"],
    });
    server.calls.length = 0;
    follower.invalidate();
    expect(await fs.readFile("b.md")).toBe("b2");
    expect(sent(server)).toEqual(["GET /api/projects/local/drone/files"]);

    // A save that named no files (an edit on disk) reloads everything too.
    await writing.writeFile("c.md", "c3");
    follower.noteSaved("local/drone", { version: "v4" });
    server.calls.length = 0;
    follower.invalidate();
    expect(await fs.readFile("c.md")).toBe("c3");
    expect(sent(server)).toEqual(["GET /api/projects/local/drone/files"]);

    // So does a fetch that finds the project moved on again.
    await writing.writeFile("c.md", "c4");
    follower.noteSaved("local/drone", {
      version: "v5",
      previous: "v4",
      paths: ["c.md"],
    });
    await writing.writeFile("b.md", "b5");
    server.calls.length = 0;
    follower.invalidate();
    expect(await fs.readFile("b.md")).toBe("b5");
    expect(sent(server)).toEqual([
      `GET /api/projects/local/drone/files?path=c.md`,
      "GET /api/projects/local/drone/files",
    ]);
  });

  it("sees another writer's changes only after invalidate", async () => {
    const server = makeFakeFolderServer();
    server.seed("drone", { "main.hcl": "a" });
    const first = tab(server, "tab-a");
    const second = tab(server, "tab-b");
    const follower = openProjectFs(second, "local/drone");
    expect(await follower.readFile("main.hcl")).toBe("a");
    await openProjectFs(first, "local/drone").writeFile("main.hcl", "b");

    expect(await follower.readFile("main.hcl")).toBe("a");
    second.invalidate();
    expect(await follower.readFile("main.hcl")).toBe("b");
  });

  it("reads a pinned project at its past state and refuses to write it", async () => {
    const server = makeFakeFolderServer();
    server.seed("drone", { "main.hcl": "a" });
    const store = tab(server);
    const fs = openProjectFs(store, "local/drone");
    expect(await fs.readFile("main.hcl")).toBe("a");

    await store.pin("local/drone", "revision=1");
    expect(await fs.readFile("main.hcl")).toBe("a");
    expect(sent(server)).toContain(
      "GET /api/projects/local/drone/files?revision=1",
    );
    await expect(fs.writeFile("main.hcl", "b")).rejects.toThrow("past state");

    await store.pin("local/drone", "");
    await fs.writeFile("main.hcl", "b");
    expect(await fs.readFile("main.hcl")).toBe("b");
  });

  it("strips trailing slashes from the base url", async () => {
    const server = makeFakeFolderServer();
    const store = new ServerProjectStore(`${BASE}///`, {
      fetch: server.fetch,
    });
    await store.listProjects();
    expect(server.calls[0]?.url).toBe(`${BASE}/api/projects`);
  });

  it("rejects when the server is unreachable or failing", async () => {
    const server = makeFakeFolderServer();
    server.networkDown = true;
    const store = tab(server);
    await expect(store.listProjects()).rejects.toThrow("network down");
    await expect(store.createProject("x")).rejects.toThrow("network down");

    server.networkDown = false;
    server.failWith = 500;
    await expect(tab(server).listProjects()).rejects.toThrow(/500/);
    await expect(tab(server).listNodes("local/x")).rejects.toThrow(/500/);
  });

  it("includes the server's reason in save failures", async () => {
    const detail = "path `docs/.gitkeep` traverses a hidden entry or symlink";
    const server = makeFakeFolderServer();
    const store = tab(server, "tab-a", "alice", (input, init) =>
      init?.method === "PUT"
        ? Promise.resolve(new Response(detail, { status: 400 }))
        : server.fetch(input, init),
    );
    const project = await store.createProject("x");
    await expect(
      store.createFile(project.id, null, "main.hcl", ""),
    ).rejects.toThrow(detail);
  });

  it("drops malformed list entries", async () => {
    const store = new ServerProjectStore(BASE, {
      fetch: () =>
        Promise.resolve(
          new Response(
            JSON.stringify({
              projects: [
                {
                  id: "local/ok",
                  name: "ok",
                  createdAt: "t0",
                  updatedAt: "t1",
                },
                { id: 42, name: "bad" },
              ],
            }),
            { status: 200 },
          ),
        ),
    });
    expect((await store.listProjects()).map((p) => p.id)).toEqual(["local/ok"]);
  });
});

describe("saving waiting edits again", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** A tab whose edit of `main.hcl` could not be saved. */
  async function waiting() {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const server = makeFakeFolderServer();
    server.seed("drone", { "main.hcl": "a", "b.md": "b", "c.md": "c" });
    const unsaved = new Set<string>();
    const store = new ServerProjectStore(BASE, {
      fetch: server.fetch,
      headers: () => ({ "x-rhizome-tab": "tab-a" }),
      onUnsaved: (id, waits) => {
        if (waits) unsaved.add(id);
        else unsaved.delete(id);
      },
    });
    const fs = openProjectFs(store, "local/drone");
    await fs.readFile("main.hcl");
    server.networkDown = true;
    await expect(fs.writeFile("main.hcl", "mine")).rejects.toThrow(TypeError);
    const remote = async (path: string, text: string) => {
      await openProjectFs(tab(server, "tab-b", "bob"), "local/drone").writeFile(
        path,
        text,
      );
      server.locks.clear();
    };
    const filesNow = () =>
      Object.fromEntries(server.projects.get("drone")?.files ?? []);
    return { server, store, fs, unsaved, remote, filesNow };
  }

  it("sends them once the server answers, without another edit", async () => {
    const { server, unsaved, filesNow } = await waiting();
    server.networkDown = false;
    await vi.advanceTimersByTimeAsync(RESAVE_MS);
    expect(filesNow()["main.hcl"]).toBe("mine");
    expect(unsaved.size).toBe(0);
    // Nothing is left to do.
    const calls = server.calls.length;
    await vi.advanceTimersByTimeAsync(10 * RESAVE_MAX_MS);
    expect(server.calls.length).toBe(calls);
  });

  it("waits longer each time the server stays away", async () => {
    const { server, unsaved, filesNow } = await waiting();
    const before = server.calls.length;
    await vi.advanceTimersByTimeAsync(10 * RESAVE_MAX_MS);
    const tries = server.calls.length - before;
    expect(tries).toBeGreaterThan(8);
    expect(tries).toBeLessThan(16);
    expect(unsaved.size).toBe(1);
    server.networkDown = false;
    await vi.advanceTimersByTimeAsync(RESAVE_MAX_MS);
    expect(filesNow()["main.hcl"]).toBe("mine");
  });

  it("does not wait when it is told that the server is back", async () => {
    const { server, store, unsaved, filesNow } = await waiting();
    server.networkDown = false;
    await store.retryUnsaved();
    expect(filesNow()["main.hcl"]).toBe("mine");
    expect(unsaved.size).toBe(0);
  });

  it("keeps what others saved meanwhile", async () => {
    const { server, store, fs, remote, filesNow } = await waiting();
    server.networkDown = false;
    await remote("b.md", "theirs");
    await store.retryUnsaved();
    expect(filesNow()).toMatchObject({ "main.hcl": "mine", "b.md": "theirs" });
    expect(await fs.readFile("b.md")).toBe("theirs");
  });

  it("holds on to them while someone else has the project", async () => {
    const { server, store, fs, unsaved, filesNow } = await waiting();
    server.networkDown = false;
    server.locks.set("drone", { tab: "tab-b", name: "bob" });
    await store.retryUnsaved();
    expect(filesNow()["main.hcl"]).toBe("a");
    expect(unsaved.size).toBe(1);
    expect(await fs.readFile("main.hcl")).toBe("mine");
    server.locks.clear();
    await vi.advanceTimersByTimeAsync(RESAVE_MAX_MS);
    expect(filesNow()["main.hcl"]).toBe("mine");
    expect(unsaved.size).toBe(0);
  });

  it("sends edits a reload has set aside", async () => {
    const { server, store, unsaved, filesNow } = await waiting();
    store.invalidate();
    server.networkDown = false;
    await vi.advanceTimersByTimeAsync(RESAVE_MS);
    expect(filesNow()["main.hcl"]).toBe("mine");
    expect(unsaved.size).toBe(0);
  });

  it("sends nothing to a project that is gone", async () => {
    const { server, store, unsaved } = await waiting();
    server.projects.delete("drone");
    server.networkDown = false;
    await store.retryUnsaved();
    expect(server.projects.has("drone")).toBe(false);
    expect(await store.listNodes("local/drone")).toEqual([]);
    expect(unsaved.size).toBe(0);
  });

  it.each(["GET", "PATCH"])(
    "hands edits over once when the project goes during its %s",
    async (method) => {
      vi.useFakeTimers();
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const server = makeFakeFolderServer();
      server.seed("drone", { "main.hcl": "a", "b.md": "b", "c.md": "c" });
      const rejected: RejectedDraft[] = [];
      const unsaved = new Set<string>();
      let evictOn: string | null = null;
      const store: ServerProjectStore = new ServerProjectStore(BASE, {
        fetch: (input, init) => {
          if (evictOn === (init?.method ?? "GET")) {
            evictOn = null;
            server.projects.delete("drone");
            store.evict("local/drone");
          }
          return server.fetch(input, init);
        },
        headers: () => ({ "x-rhizome-tab": "tab-a" }),
        onRejected: (draft) => rejected.push(draft),
        onUnsaved: (id, waits) => {
          if (waits) unsaved.add(id);
          else unsaved.delete(id);
        },
      });
      const fs = openProjectFs(store, "local/drone");
      await fs.readFile("main.hcl");
      server.networkDown = true;
      await expect(fs.writeFile("main.hcl", "mine")).rejects.toThrow(TypeError);
      server.networkDown = false;
      evictOn = method;
      await store.retryUnsaved();
      await vi.advanceTimersByTimeAsync(RESAVE_MAX_MS);
      await store.listNodes("local/drone");
      expect(evictOn).toBeNull();
      expect(rejected.map((draft) => draft.files[2]?.content)).toEqual([
        "mine",
      ]);
      expect(unsaved.size).toBe(0);
    },
  );
});
