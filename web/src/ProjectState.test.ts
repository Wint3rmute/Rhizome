import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  createProjectWithFiles,
  createProjectWithMainFile,
  projectStore,
} from "./ProjectState.svelte";
import { openProjectFs } from "./vfs/fs";
import { initWasmForTests } from "./testing/wasmInit";

beforeAll(initWasmForTests);

describe("createProjectWithMainFile", () => {
  it("seeds main.hcl and an empty docs folder without hidden files", async () => {
    const name = `gitkeep-regression-${String(Date.now())}`;
    const content = 'system "main" {\n  full_name = "Main system"\n}\n';
    const project = await createProjectWithMainFile(name, content);

    const fs = openProjectFs(projectStore, project.id);
    await expect(fs.readFile("main.hcl")).resolves.toBe(content);

    const root = await fs.readdir(".", { recursive: true });
    const paths = root.map((entry) => entry.path);
    // Empty docs/ must persist as a directory entry.
    expect(paths).toContain("docs");
    // No hidden entries (e.g. docs/.gitkeep): the server rejects them with 400.
    expect(
      paths.filter((path) =>
        path.split("/").some((segment) => segment.startsWith(".")),
      ),
    ).toEqual([]);
  });

  it("writes the seed in one batch", async () => {
    const spy = vi.spyOn(projectStore, "writeFiles");
    const name = `seed-batch-${String(Date.now())}`;
    await createProjectWithMainFile(name, 'system "main" {}\n');
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });
});

describe("createProjectWithFiles", () => {
  it("releases the project name if the first write fails", async () => {
    const name = `retry-${String(Date.now())}`;
    const files = [{ path: "main.hcl", content: "" }];
    const write = vi
      .spyOn(projectStore, "writeFiles")
      .mockRejectedValueOnce(new Error("save failed"));
    try {
      await expect(createProjectWithFiles(name, files)).rejects.toThrow(
        "save failed",
      );
    } finally {
      write.mockRestore();
    }
    expect(await projectStore.listProjects()).not.toContainEqual(
      expect.objectContaining({ name }),
    );
    await expect(createProjectWithFiles(name, files)).resolves.toMatchObject({
      name,
    });
  });

  it("writes every file in one batch", async () => {
    const spy = vi.spyOn(projectStore, "writeFiles");
    const name = `example-batch-${String(Date.now())}`;
    const project = await createProjectWithFiles(name, [
      { path: "main.hcl", content: 'system "main" {}\n' },
      { path: "docs/note.md", content: "# Note\n" },
    ]);
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
    const fs = openProjectFs(projectStore, project.id);
    await expect(fs.readFile("main.hcl")).resolves.toBe('system "main" {}\n');
    await expect(fs.readFile("docs/note.md")).resolves.toBe("# Note\n");
  });
});
