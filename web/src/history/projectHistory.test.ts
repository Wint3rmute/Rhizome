import { afterEach, describe, expect, it, vi } from "vitest";
import { openProjectFs, type ProjectFs } from "../vfs/fs";
import type { FileReplacement } from "../vfs/operations";
import { InMemoryProjectStore, statusError } from "../vfs/vfsStore";
import {
  dropProjectHistory,
  fileTransaction,
  projectHistory,
  type FileChange,
} from "./projectHistory";

function memoryFs(files: Record<string, string>) {
  const store = new Map(Object.entries(files));
  const fs = {
    store,
    readFile(path: string): Promise<string> {
      const text = store.get(path);
      return text === undefined
        ? Promise.reject(new Error(`missing: ${path}`))
        : Promise.resolve(text);
    },
    replaceFiles(files: readonly FileReplacement[]): Promise<void> {
      for (const { path, content } of files) {
        if (content === null) store.delete(path);
        else store.set(path, content);
      }
      return Promise.resolve();
    },
  };
  return fs as typeof fs & ProjectFs;
}

describe("projectHistory", () => {
  it("hands every page the same history until the project closes", () => {
    const history = projectHistory("p1");
    expect(projectHistory("p1")).toBe(history);
    expect(projectHistory("p2")).not.toBe(history);
    dropProjectHistory("p1");
    expect(projectHistory("p1")).not.toBe(history);
    dropProjectHistory("p1");
    dropProjectHistory("p2");
  });

  it("undoes and redoes by writing the recorded files", async () => {
    const fs = memoryFs({ "main.hcl": "a", "docs/x.md": "doc" });
    const history = projectHistory("files");
    const tx = fileTransaction({
      label: "edit",
      fs,
      run: (): Promise<FileChange[]> => {
        fs.store.set("main.hcl", "b");
        fs.store.set("docs/y.md", "doc");
        fs.store.delete("docs/x.md");
        return Promise.resolve([
          { path: "main.hcl", before: "a", after: "b" },
          { path: "docs/y.md", before: null, after: "doc" },
          { path: "docs/x.md", before: "doc", after: null },
        ]);
      },
    });
    expect(await history.execute(tx)).toBe(true);

    expect(await history.undo()).toBe(true);
    expect(Object.fromEntries(fs.store)).toEqual({
      "main.hcl": "a",
      "docs/x.md": "doc",
    });

    expect(await history.redo()).toBe(true);
    expect(Object.fromEntries(fs.store)).toEqual({
      "main.hcl": "b",
      "docs/y.md": "doc",
    });
    dropProjectHistory("files");
  });

  it("pushes nothing when the edit is refused", async () => {
    const history = projectHistory("refused");
    const applied = await history.execute(
      fileTransaction({
        label: "no",
        fs: memoryFs({}),
        run: () => Promise.resolve(null),
      }),
    );
    expect(applied).toBe(false);
    expect(history.canUndo).toBe(false);
    dropProjectHistory("refused");
  });

  it("orders entries of a side stack with the shared ones", async () => {
    const history = projectHistory("seq");
    await history.execute(
      fileTransaction({
        label: "one",
        fs: memoryFs({}),
        run: () => Promise.resolve([]),
      }),
    );
    const side = history.nextSeq();
    expect(history.undoSeq).toBeLessThan(side);
    dropProjectHistory("seq");
  });
});

describe("history and changes made elsewhere", () => {
  let id = "";
  afterEach(() => {
    dropProjectHistory(id);
  });

  /** A project whose `main.hcl` this tab renamed from "a" to "b", and moved
   * a doc along. `remote` edits it past this tab's history. */
  async function renamed() {
    const store = new InMemoryProjectStore();
    id = (await store.createProject("P")).id;
    const fs = openProjectFs(store, id);
    await fs.writeFiles([
      { path: "main.hcl", content: "a" },
      { path: "docs/a.md", content: "doc" },
    ]);
    const history = projectHistory(id);
    await history.execute(
      fileTransaction({
        label: "rename",
        fs,
        run: async (): Promise<FileChange[]> => {
          await fs.writeFile("main.hcl", "b");
          await fs.rename("docs/a.md", "docs/b.md");
          return [
            { path: "main.hcl", before: "a", after: "b" },
            { path: "docs/b.md", before: null, after: "doc" },
            { path: "docs/a.md", before: "doc", after: null },
          ];
        },
      }),
    );
    const remote = (path: string, content: string) =>
      store.writeFiles(id, [{ path, content }]);
    return { store, fs, history, remote };
  }

  it("does not undo over a file someone else changed since", async () => {
    const { fs, history, remote } = await renamed();
    await remote("docs/b.md", "doc, with their edit");
    expect(await history.undo()).toBe(false);
    // Not even the files they left alone.
    expect(await fs.readFile("main.hcl")).toBe("b");
    expect(await fs.readFile("docs/b.md")).toBe("doc, with their edit");
    expect(history.canUndo).toBe(false);
  });

  it("does not redo over a file someone else changed since", async () => {
    const { fs, history, remote } = await renamed();
    expect(await history.undo()).toBe(true);
    await remote("main.hcl", "a, with their edit");
    expect(await history.redo()).toBe(false);
    expect(await fs.readFile("main.hcl")).toBe("a, with their edit");
    expect(await fs.readFile("docs/a.md")).toBe("doc");
    expect(history.canRedo).toBe(false);
  });

  it("forgets older steps once this tab edits on top of their change", async () => {
    const { fs, history, remote } = await renamed();
    await remote("main.hcl", "b, with their edit");
    await fs.writeFile("main.hcl", "b, with their edit and mine");
    expect(await history.undo()).toBe(false);
    expect(await fs.readFile("main.hcl")).toBe("b, with their edit and mine");
  });

  it("keeps its steps through other files' changes and its own later edits", async () => {
    const { fs, history, remote } = await renamed();
    await remote("docs/c.md", "theirs");
    // This tab's own later edits, the second while the first is being saved.
    await Promise.all([
      fs.writeFile("main.hcl", "b2"),
      fs.writeFile("main.hcl", "b3"),
    ]);
    expect(await history.undo()).toBe(true);
    expect(await fs.readFile("main.hcl")).toBe("a");
    expect(await fs.readFile("docs/a.md")).toBe("doc");
    expect(await fs.readFile("docs/c.md")).toBe("theirs");
    expect(await history.redo()).toBe(true);
    expect(await fs.readFile("main.hcl")).toBe("b");
  });

  it("takes two steps asked for at once one after the other", async () => {
    const { fs, history } = await renamed();
    await history.execute(
      fileTransaction({
        label: "edit",
        fs,
        run: async (): Promise<FileChange[]> => {
          await fs.writeFile("main.hcl", "c");
          return [{ path: "main.hcl", before: "b", after: "c" }];
        },
      }),
    );
    expect(await Promise.all([history.undo(), history.undo()])).toEqual([
      true,
      true,
    ]);
    expect(await fs.readFile("main.hcl")).toBe("a");
  });

  it("forgets everything once the server refuses an edit of this tab", async () => {
    const { store, fs, history } = await renamed();
    vi.spyOn(store, "updateFileContent").mockRejectedValue(
      statusError("changed", 409),
    );
    await expect(fs.writeFile("main.hcl", "c")).rejects.toThrow("changed");
    expect(history.canUndo).toBe(false);
  });
});
