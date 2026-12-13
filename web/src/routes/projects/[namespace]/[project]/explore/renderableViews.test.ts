import init from "rhizome";
import * as nodeFs from "node:fs/promises";
import * as path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { InMemoryProjectStore } from "../../../../../vfs/vfsStore";
import { openProjectFs } from "../../../../../vfs/fs";
import {
  emptyDiagramLayout,
  VIEW_LAYOUT_DIR,
  writeDiagramLayoutFile,
} from "../modeling/persistence";
import { listRenderableViews } from "./renderableViews";

beforeAll(async () => {
  const wasmPath = path.resolve(
    __dirname,
    "../../../../../../../crates/rhizome-wasm/pkg/rhizome_wasm_bg.wasm",
  );
  await init({ module_or_path: await nodeFs.readFile(wasmPath) });
});

async function projectFs() {
  const store = new InMemoryProjectStore();
  const project = await store.createProject("test");
  return openProjectFs(store, project.id);
}

describe("listRenderableViews", () => {
  it("lists only views with something placed on the canvas", async () => {
    const fs = await projectFs();
    await writeDiagramLayoutFile(
      fs,
      `${VIEW_LAYOUT_DIR}/main.hcl`,
      {
        ...emptyDiagramLayout(),
        checked: { "sys/a": { x: 0, y: 0, width: 150, height: 90 } },
      },
      "sys",
    );
    // A view with nothing placed (e.g. a filter-only view) has no picture.
    await fs.writeFile(
      `${VIEW_LAYOUT_DIR}/filtered.hcl`,
      'view "filtered" {\n  system = "sys"\n}\n',
    );
    await fs.writeFile(`${VIEW_LAYOUT_DIR}/notes.txt`, "not a view");

    const views = await listRenderableViews(fs);
    expect(views.map((v) => v.path)).toEqual(["main.hcl"]);
  });

  it("is empty when the project has no views directory", async () => {
    const fs = await projectFs();
    expect(await listRenderableViews(fs)).toEqual([]);
  });
});
