import init from "rhizome";
import * as nodeFs from "node:fs/promises";
import * as path from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openProjectFs, type ProjectFs } from "../../../../../vfs/fs";
import { InMemoryProjectStore } from "../../../../../vfs/vfsStore";
import {
  parse_views,
  type RenameEffect,
} from "../../../../../rhizome_wasm_wrapper";
import {
  followRenames,
  renameComponentKeys,
  renamedKey,
  renameFilterComponents,
  renameOpenView,
  renamePortEntries,
  renameSavedConnections,
  renameVisiblePorts,
  unfollowRenames,
} from "./renames";

beforeAll(async () => {
  const wasmPath = path.resolve(
    __dirname,
    "../../../../../../../crates/rhizome-wasm/pkg/rhizome_wasm_bg.wasm",
  );
  await init({ module_or_path: await nodeFs.readFile(wasmPath) });
});

// System `home` renamed to `house`: the binding, every key under it, the doc.
const systemRename: RenameEffect[] = [
  { kind: "system", from: "home", to: "house" },
  { kind: "node", from: "home/p", to: "house/p" },
  { kind: "node", from: "home/p/l", to: "house/p/l" },
  { kind: "doc", from: "home", to: "house" },
];
const portRename: RenameEffect[] = [
  { kind: "port", component: "home/p", from: "link", to: "eth" },
];
const connectionRename: RenameEffect[] = [
  { kind: "connection", system: "home", from: "ethernet", to: "lan" },
];
const relabel = (kept: boolean, to = "router"): RenameEffect[] => [
  { kind: "filter_component", system: "home", from: "p", to, kept },
];

describe("the open view", () => {
  it("moves renamed keys, leaving others and never overwriting", () => {
    const byKey = { "home/p": 1, "home/p/l": 2, "home/solo": 3 };
    expect(renameComponentKeys(byKey, systemRename)).toEqual({
      "house/p": 1,
      "house/p/l": 2,
      "home/solo": 3,
    });
    // The input is not mutated (it is the undo snapshot's source).
    expect(Object.keys(byKey)).toContain("home/p");
    const taken = { "home/p": 1, "house/p": 9 };
    expect(renameComponentKeys(taken, systemRename)).toEqual(taken);
    expect(renamedKey("home/p/l", systemRename)).toBe("house/p/l");
    expect(renamedKey("home/solo", systemRename)).toBe("home/solo");
  });

  it("moves a renamed port's entries on its component only", () => {
    const spots = {
      "home/p": { link: 1, wifi: 2 },
      "home/solo": { link: 3 },
    };
    expect(renamePortEntries(spots, portRename)).toEqual({
      "home/p": { eth: 1, wifi: 2 },
      "home/solo": { link: 3 },
    });
    expect(Object.keys(spots["home/p"])).toContain("link");
    const taken = { "home/p": { link: 1, eth: 2 } };
    expect(renamePortEntries(taken, portRename)).toEqual(taken);
    expect(
      renameVisiblePorts(
        { "home/p": ["link", "wifi"], "home/solo": ["link"] },
        portRename,
      ),
    ).toEqual({ "home/p": ["eth", "wifi"], "home/solo": ["link"] });
  });

  it("moves a renamed connection's entry in views over its system only", () => {
    const saved = { ethernet: { hidden: true }, app: { hidden: true } };
    expect(renameSavedConnections(saved, connectionRename, "home")).toEqual({
      lan: { hidden: true },
      app: { hidden: true },
    });
    expect(renameSavedConnections(saved, connectionRename, "office")).toEqual(
      saved,
    );
    const taken = { ethernet: { hidden: true }, lan: { hidden: false } };
    expect(renameSavedConnections(taken, connectionRename, "home")).toEqual(
      taken,
    );
  });

  it("follows a relabeled component in the filter list of views over its system", () => {
    const listed = ["p", "solo"];
    expect(renameFilterComponents(listed, relabel(false), "home")).toEqual([
      "router",
      "solo",
    ]);
    expect(listed).toEqual(["p", "solo"]);
    // Other components still labeled `p`: the new label joins it.
    expect(renameFilterComponents(listed, relabel(true), "home")).toEqual([
      "p",
      "solo",
      "router",
    ]);
    // Already listed: the old label only goes away (or stays, when kept).
    expect(
      renameFilterComponents(listed, relabel(false, "solo"), "home"),
    ).toEqual(["solo"]);
    expect(
      renameFilterComponents(listed, relabel(true, "solo"), "home"),
    ).toEqual(listed);
    expect(renameFilterComponents(listed, relabel(false), "office")).toEqual(
      listed,
    );
    expect(renameFilterComponents(["solo"], relabel(false), "home")).toEqual([
      "solo",
    ]);
  });

  it("re-keys every map of the open view in one call", () => {
    const view = renameOpenView(
      {
        checked: { "home/p": { x: 1, y: 2 } },
        savedLayout: { "home/p/l": { x: 3, y: 4 } },
        portPositions: { "home/p": { link: { side: "left", offset: 0.5 } } },
        visiblePorts: { "home/p": ["link"] },
        savedConnections: { ethernet: { hidden: true } },
        filterComponents: ["p", "l"],
      },
      [
        ...systemRename,
        { kind: "port", component: "house/p", from: "link", to: "eth" },
        { kind: "connection", system: "house", from: "ethernet", to: "lan" },
        {
          kind: "filter_component",
          system: "house",
          from: "l",
          to: "leaf",
          kept: false,
        },
      ],
      "home",
    );
    expect(view).toEqual({
      checked: { "house/p": { x: 1, y: 2 } },
      savedLayout: { "house/p/l": { x: 3, y: 4 } },
      portPositions: { "house/p": { eth: { side: "left", offset: 0.5 } } },
      visiblePorts: { "house/p": ["eth"] },
      savedConnections: { lan: { hidden: true } },
      filterComponents: ["p", "leaf"],
    });
  });
});

describe("followRenames", () => {
  let fs: ProjectFs;
  const view = (name: string, system: string) => `view "${name}" {
  system = "${system}"

  node "${system}/p" {
    x = 10
    y = 20

    port "link" {
      visible = true
    }
  }

  node "${system}/p/l" {
    x = 30
    y = 40
  }

  connection "ethernet" {
    hidden = true
  }
}
`;

  beforeEach(async () => {
    const store = new InMemoryProjectStore();
    const project = await store.createProject("p");
    fs = openProjectFs(store, project.id);
    await fs.mkdir("views/nested", { recursive: true });
    await fs.mkdir("docs", { recursive: true });
    await fs.writeFile("views/open.hcl", view("open", "home"));
    await fs.writeFile("views/nested/other.hcl", view("other", "home"));
    await fs.writeFile("views/away.hcl", view("away", "away"));
    await fs.writeFile("views/broken.hcl", "view {");
    await fs.writeFile("docs/home.md", "# Home\n");
  });

  it("rewrites every other view and moves the doc, and undoes both", async () => {
    const followed = await followRenames(fs, systemRename, "views/open.hcl");
    expect([...followed.files.keys()]).toEqual(["views/nested/other.hcl"]);
    // The undo snapshot is the file before the rename.
    expect(followed.files.get("views/nested/other.hcl")).toBe(
      view("other", "home"),
    );
    const [other] = parse_views(await fs.readFile("views/nested/other.hcl"));
    expect(other?.system).toBe("house");
    expect(other?.nodes?.map((n) => n.component)).toEqual([
      "house/p",
      "house/p/l",
    ]);
    expect(followed.docs).toEqual([
      { from: "docs/home.md", to: "docs/house.md" },
    ]);
    expect(await fs.readFile("docs/house.md")).toBe("# Home\n");
    // The open view is the caller's to re-key in memory; views over another
    // system and broken views are left byte-identical.
    expect(await fs.readFile("views/open.hcl")).toBe(view("open", "home"));
    expect(await fs.readFile("views/away.hcl")).toBe(view("away", "away"));
    expect(await fs.readFile("views/broken.hcl")).toBe("view {");

    await unfollowRenames(fs, followed);
    expect(await fs.readFile("views/nested/other.hcl")).toBe(
      view("other", "home"),
    );
    expect(await fs.readFile("docs/home.md")).toBe("# Home\n");
    await expect(fs.readFile("docs/house.md")).rejects.toThrow();
  });

  it("moves a doc kept in a subfolder of docs/, and undoes it", async () => {
    await fs.mkdir("docs/sites", { recursive: true });
    await fs.writeFile("docs/sites/home.md", "# Site\n");
    const followed = await followRenames(fs, systemRename, null);
    expect(followed.docs).toEqual([
      { from: "docs/home.md", to: "docs/house.md" },
      { from: "docs/sites/home.md", to: "docs/sites/house.md" },
    ]);
    expect(await fs.readFile("docs/sites/house.md")).toBe("# Site\n");
    await unfollowRenames(fs, followed);
    expect(await fs.readFile("docs/sites/home.md")).toBe("# Site\n");
    await expect(fs.readFile("docs/sites/house.md")).rejects.toThrow();
  });

  it("re-keys the filter list of views over the system", async () => {
    await fs.writeFile(
      "views/filtered.hcl",
      `view "filtered" {
  system = "home"

  filter {
    components = ["p", "solo"]
  }
}
`,
    );
    const followed = await followRenames(fs, relabel(false), null);
    expect([...followed.files.keys()]).toEqual(["views/filtered.hcl"]);
    const [filtered] = parse_views(await fs.readFile("views/filtered.hcl"));
    expect(filtered?.filter?.components).toEqual(["router", "solo"]);
  });

  it("re-keys port and connection blocks in views over the system", async () => {
    await followRenames(fs, [...portRename, ...connectionRename], null);
    const [open] = parse_views(await fs.readFile("views/open.hcl"));
    expect(open?.nodes?.[0]?.ports).toEqual([
      expect.objectContaining({ port: "eth", visible: true }),
    ]);
    expect(open?.connections).toEqual([
      expect.objectContaining({ connection: "lan", hidden: true }),
    ]);
    const [away] = parse_views(await fs.readFile("views/away.hcl"));
    expect(away?.connections?.[0]?.connection).toBe("ethernet");
  });

  it("leaves a missing doc and never overwrites one under the new name", async () => {
    await fs.writeFile("docs/house.md", "# House\n");
    const followed = await followRenames(fs, systemRename, null);
    expect(followed.docs).toEqual([]);
    expect(await fs.readFile("docs/home.md")).toBe("# Home\n");
    expect(await fs.readFile("docs/house.md")).toBe("# House\n");

    const missing = await followRenames(
      fs,
      [{ kind: "doc", from: "nope", to: "other" }],
      null,
    );
    expect(missing).toEqual({ files: new Map(), docs: [] });
  });

  it("does nothing without renames", async () => {
    expect(await followRenames(fs, [], null)).toEqual({
      files: new Map(),
      docs: [],
    });
  });

  it("rewrites the Flow steps that name what moved, and undoes them", async () => {
    const flow = `# The tour.
flow {
  step "p" {
    view = "open" # the open view

    highlight {
      instances   = ["home/p/l", "home/solo"]
      connections = ["home/ethernet"]
    }
  }
}
`;
    await fs.mkdir("flows", { recursive: true });
    await fs.writeFile("flows/tour.hcl", flow);
    await fs.writeFile("flows/broken.hcl", "flow {");
    const followed = await followRenames(
      fs,
      [
        ...systemRename,
        { kind: "connection_path", from: "home/ethernet", to: "house/lan" },
      ],
      null,
    );
    expect(
      [...followed.files.keys()].filter((path) => path.startsWith("flows/")),
    ).toEqual(["flows/tour.hcl"]);
    // Only the names change: comments and layout stay.
    expect(await fs.readFile("flows/tour.hcl")).toBe(
      flow
        .replace(`"home/p/l"`, `"house/p/l"`)
        .replace(`"home/ethernet"`, `"house/lan"`),
    );
    expect(await fs.readFile("flows/broken.hcl")).toBe("flow {");

    await unfollowRenames(fs, followed);
    expect(await fs.readFile("flows/tour.hcl")).toBe(flow);
  });
});
