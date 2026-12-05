import init from "rhizome";
import * as nodeFs from "node:fs/promises";
import * as path from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openProjectFs, type ProjectFs } from "../../../../vfs/fs";
import { InMemoryProjectStore } from "../../../../vfs/vfsStore";
import { parse_views } from "../../../../rhizome_wasm_wrapper";
import { renameSystemsInViewFiles } from "./systemRenames";

beforeAll(async () => {
  const wasmPath = path.resolve(
    __dirname,
    "../../../../../../crates/rhizome-wasm/pkg/rhizome_wasm_bg.wasm",
  );
  await init({ module_or_path: await nodeFs.readFile(wasmPath) });
});

// `home` renamed to `house`: the binding and both nodes move.
const systemRenames = [{ from: "home", to: "house" }];
const componentRenames = [
  { from: "home/p", to: "house/p" },
  { from: "home/p/l", to: "house/p/l" },
];

describe("renameSystemsInViewFiles", () => {
  let fs: ProjectFs;
  const view = (name: string, system: string) => `view "${name}" {
  system = "${system}"

  node "${system}/p" {
    x = 10
    y = 20
  }

  node "${system}/p/l" {
    x = 30
    y = 40
  }
}
`;

  beforeEach(async () => {
    const store = new InMemoryProjectStore();
    const project = await store.createProject("p");
    fs = openProjectFs(store, project.id);
    await fs.mkdir("views", { recursive: true });
    await fs.writeFile("views/main.hcl", view("main", "home"));
    await fs.writeFile("views/away.hcl", view("away", "away"));
    await fs.writeFile("views/broken.hcl", "view {");
  });

  it("re-binds views and re-keys nodes as one rewrite per file", async () => {
    const previous = await renameSystemsInViewFiles(
      fs,
      systemRenames,
      componentRenames,
      null,
    );
    expect([...previous.keys()]).toEqual(["views/main.hcl"]);
    // The undo snapshot is the file before the rename, not halfway through.
    expect(previous.get("views/main.hcl")).toBe(view("main", "home"));
    const [main] = parse_views(await fs.readFile("views/main.hcl"));
    expect(main?.system).toBe("house");
    expect(main?.nodes?.map((n) => n.component)).toEqual([
      "house/p",
      "house/p/l",
    ]);
    expect(await fs.readFile("views/away.hcl")).toBe(view("away", "away"));
    expect(await fs.readFile("views/broken.hcl")).toBe("view {");
  });

  it("re-binds an empty view that has no nodes to re-key", async () => {
    await fs.writeFile(
      "views/empty.hcl",
      `view "empty" {\n  system = "home"\n}\n`,
    );
    await renameSystemsInViewFiles(fs, systemRenames, [], "views/main.hcl");
    const [empty] = parse_views(await fs.readFile("views/empty.hcl"));
    expect(empty?.system).toBe("house");
    expect(await fs.readFile("views/main.hcl")).toBe(view("main", "home"));
  });

  it("does nothing without renames", async () => {
    expect((await renameSystemsInViewFiles(fs, [], [], null)).size).toBe(0);
  });
});
