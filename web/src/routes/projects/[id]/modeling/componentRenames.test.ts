import init from "rhizome";
import * as nodeFs from "node:fs/promises";
import * as path from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openProjectFs, type ProjectFs } from "../../../../vfs/fs";
import { InMemoryProjectStore } from "../../../../vfs/vfsStore";
import { parse_views } from "../../../../rhizome_wasm_wrapper";
import {
  renameComponentKeys,
  renameComponentsInViewFiles,
  renamedKey,
} from "./componentRenames";

beforeAll(async () => {
  const wasmPath = path.resolve(
    __dirname,
    "../../../../../../crates/rhizome-wasm/pkg/rhizome_wasm_bg.wasm",
  );
  await init({ module_or_path: await nodeFs.readFile(wasmPath) });
});

// `home/p` renamed to `home/q`: the node and its child both move.
const renames = [
  { from: "home/p", to: "home/q" },
  { from: "home/p/l", to: "home/q/l" },
];

describe("renameComponentKeys", () => {
  it("moves the renamed node and its descendants, leaving others", () => {
    const byKey = { "home/p": 1, "home/p/l": 2, "home/solo": 3 };
    expect(renameComponentKeys(byKey, renames)).toEqual({
      "home/q": 1,
      "home/q/l": 2,
      "home/solo": 3,
    });
    // The input is not mutated (it is the undo snapshot's source).
    expect(Object.keys(byKey)).toContain("home/p");
  });

  it("never overwrites an entry already under the new key", () => {
    const byKey = { "home/p": 1, "home/q": 9 };
    expect(renameComponentKeys(byKey, renames)).toEqual({
      "home/p": 1,
      "home/q": 9,
    });
  });

  it("maps a single key", () => {
    expect(renamedKey("home/p/l", renames)).toBe("home/q/l");
    expect(renamedKey("home/solo", renames)).toBe("home/solo");
  });
});

describe("renameComponentsInViewFiles", () => {
  let fs: ProjectFs;
  const view = (name: string) => `view "${name}" {
  system = "home"

  node "home/p" {
    x = 10
    y = 20
  }

  node "home/p/l" {
    x = 30
    y = 40
  }
}
`;

  beforeEach(async () => {
    const store = new InMemoryProjectStore();
    const project = await store.createProject("p");
    fs = openProjectFs(store, project.id);
    await fs.mkdir("views/nested", { recursive: true });
    await fs.writeFile("views/open.hcl", view("open"));
    await fs.writeFile("views/nested/other.hcl", view("other"));
    await fs.writeFile("views/broken.hcl", "view {");
  });

  it("rewrites every other view and returns their previous content", async () => {
    const previous = await renameComponentsInViewFiles(
      fs,
      renames,
      "views/open.hcl",
    );
    expect([...previous.keys()]).toEqual(["views/nested/other.hcl"]);
    expect(previous.get("views/nested/other.hcl")).toBe(view("other"));
    const [other] = parse_views(await fs.readFile("views/nested/other.hcl"));
    expect(other?.nodes?.map((n) => [n.component, n.x])).toEqual([
      ["home/q", 10],
      ["home/q/l", 30],
    ]);
    expect(await fs.readFile("views/open.hcl")).toBe(view("open"));
    expect(await fs.readFile("views/broken.hcl")).toBe("view {");
  });

  it("does nothing without renames", async () => {
    expect((await renameComponentsInViewFiles(fs, [], null)).size).toBe(0);
  });
});
