import init from "rhizome";
import * as nodeFs from "node:fs/promises";
import * as path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { TransactionManager } from "../../../../../history/TransactionManager";
import type { ProjectFs } from "../../../../../vfs/fs";
import type { FileReplacement } from "../../../../../vfs/operations";
import { createFlow, toggleHighlight } from "./flowEdit";
import {
  deleteFlowFile,
  flowFileTransaction,
  flowPath,
  onFlow,
} from "./flowSave";

beforeAll(async () => {
  const wasmPath = path.resolve(
    __dirname,
    "../../../../../../../crates/rhizome-wasm/pkg/rhizome_wasm_bg.wasm",
  );
  await init({ module_or_path: await nodeFs.readFile(wasmPath) });
});

const COMMENTED = `# A tour of the drone.
flow {
  full_name = "Tour" # display name

  step "overview" {
    view = "mission"
  }
}
`;

function memoryFs(files: Record<string, string>, locked = false) {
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
      if (locked)
        return Promise.reject(Object.assign(new Error(), { status: 409 }));
      for (const { path, content } of files) {
        if (content === null) store.delete(path);
        else store.set(path, content);
      }
      return Promise.resolve();
    },
  };
  return fs as typeof fs & ProjectFs;
}

const CANONICAL_HIGHLIGHT = `flow {
  full_name   = "Tour"

  step "overview" {
    view        = "mission"

    highlight {
      instances   = ["mission/drone"]
    }
  }
}
`;

describe("flowFileTransaction", () => {
  it("swaps the whole file, and undo and redo write the old and new text", async () => {
    const fs = memoryFs({ "flows/tour.hcl": COMMENTED });
    const history = new TransactionManager();
    const onLocked = vi.fn(() => Promise.resolve());
    const applied = await history.execute(
      flowFileTransaction({
        label: "highlight",
        fs,
        path: flowPath("tour"),
        edit: onFlow((flow) => ({
          flow: toggleHighlight(flow, 0, "instance", "mission/drone"),
        })),
        onLocked,
      }),
    );
    expect(applied).toBe(true);
    expect(fs.store.get("flows/tour.hcl")).toBe(CANONICAL_HIGHLIGHT);

    await history.undo();
    expect(fs.store.get("flows/tour.hcl")).toBe(COMMENTED);
    await history.redo();
    expect(fs.store.get("flows/tour.hcl")).toBe(CANONICAL_HIGHLIGHT);
    expect(onLocked).not.toHaveBeenCalled();
  });

  it("creates and deletes a Flow file", async () => {
    const fs = memoryFs({});
    const history = new TransactionManager();
    const flow = createFlow("Signal check", "mission", []);
    const path = flowPath(flow.label);
    const onLocked = () => Promise.resolve();
    await history.execute(
      flowFileTransaction({
        label: "new",
        fs,
        path,
        edit: () => ({ flow }),
        onLocked,
      }),
    );
    expect(fs.store.get("flows/signal-check.hcl")).toContain('step "step-1" {');
    await history.execute(
      flowFileTransaction({
        label: "delete",
        fs,
        path,
        edit: () => ({ flow: null }),
        onLocked,
      }),
    );
    expect(fs.store.has(path)).toBe(false);
    await history.undo();
    expect(fs.store.has(path)).toBe(true);
    await history.undo();
    expect(fs.store.has(path)).toBe(false);
  });

  it("never overwrites a file that holds no Flow", async () => {
    const fs = memoryFs({ "flows/tour.hcl": "flow {" });
    const history = new TransactionManager();
    const applied = await history.execute(
      flowFileTransaction({
        label: "x",
        fs,
        path: flowPath("tour"),
        edit: onFlow((flow) => ({ flow })),
        onLocked: () => Promise.resolve(),
      }),
    );
    expect(applied).toBe(false);
    expect(fs.store.get("flows/tour.hcl")).toBe("flow {");
  });

  it("leaves a file with a second Flow or a labeled Flow alone", async () => {
    // One Flow per file, named by the file: neither shape is a Flow, so an
    // edit would otherwise drop the other Flow with it.
    for (const text of ["flow {}\nflow {}\n", 'flow "tour" {}\n']) {
      const fs = memoryFs({ "flows/tour.hcl": text });
      const history = new TransactionManager();
      const applied = await history.execute(
        flowFileTransaction({
          label: "x",
          fs,
          path: flowPath("tour"),
          edit: onFlow((flow) => ({ flow: { ...flow, full_name: "Changed" } })),
          onLocked: () => Promise.resolve(),
        }),
      );
      expect(applied).toBe(false);
      expect(fs.store.get("flows/tour.hcl")).toBe(text);
    }
  });

  it("deletes a Flow's file, but not a file that holds no Flow", async () => {
    const fs = memoryFs({
      "flows/tour.hcl": CANONICAL_HIGHLIGHT,
      "flows/broken.hcl": "flow {",
    });
    const history = new TransactionManager();
    const remove = (label: string) =>
      history.execute(
        flowFileTransaction({
          label: "delete",
          fs,
          path: flowPath(label),
          edit: deleteFlowFile,
          onLocked: () => Promise.resolve(),
        }),
      );
    expect(await remove("broken")).toBe(false);
    expect(fs.store.has("flows/broken.hcl")).toBe(true);
    expect(await remove("tour")).toBe(true);
    expect(fs.store.has("flows/tour.hcl")).toBe(false);
  });

  it("pushes nothing for a refused or empty edit", async () => {
    const fs = memoryFs({ "flows/tour.hcl": CANONICAL_HIGHLIGHT });
    const history = new TransactionManager();
    const onLocked = () => Promise.resolve();
    const path = flowPath("tour");
    expect(
      await history.execute(
        flowFileTransaction({
          label: "x",
          fs,
          path,
          edit: () => undefined,
          onLocked,
        }),
      ),
    ).toBe(false);
    expect(
      await history.execute(
        flowFileTransaction({
          label: "x",
          fs,
          path,
          edit: (f) => (f ? { flow: f } : undefined),
          onLocked,
        }),
      ),
    ).toBe(false);
    expect(history.canUndo).toBe(false);
  });

  it("goes through the lock-loss path when the write is refused", async () => {
    const fs = memoryFs({ "flows/tour.hcl": COMMENTED }, true);
    const history = new TransactionManager();
    const onLocked = vi.fn(() => Promise.resolve());
    const applied = await history.execute(
      flowFileTransaction({
        label: "highlight",
        fs,
        path: flowPath("tour"),
        edit: onFlow((flow) => ({
          flow: toggleHighlight(flow, 0, "instance", "mission/drone"),
        })),
        onLocked,
      }),
    );
    expect(applied).toBe(false);
    expect(onLocked).toHaveBeenCalledOnce();
    expect(fs.store.get("flows/tour.hcl")).toBe(COMMENTED);
  });
});
