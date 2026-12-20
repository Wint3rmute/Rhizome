import { describe, expect, it } from "vitest";
import type { ProjectFs } from "../vfs/fs";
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
    writeFile(path: string, text: string): Promise<void> {
      store.set(path, text);
      return Promise.resolve();
    },
    mkdir(): Promise<void> {
      return Promise.resolve();
    },
    rm(path: string): Promise<void> {
      store.delete(path);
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
