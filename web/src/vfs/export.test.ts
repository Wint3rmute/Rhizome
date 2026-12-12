import { beforeEach, describe, expect, it } from "vitest";
import { InMemoryProjectStore } from "./vfsStore";
import { openProjectFs, type ProjectFs } from "./fs";
import { projectArchiveEntries } from "./export";

let fs: ProjectFs;

beforeEach(async () => {
  const store = new InMemoryProjectStore();
  const project = await store.createProject("homelab");
  fs = openProjectFs(store, project.id);
});

describe("projectArchiveEntries", () => {
  it("puts every file under a folder named after the project, ready for examples/<name>/", async () => {
    await fs.writeFile("main.hcl", 'system "Homelab" {}');
    await fs.mkdir("views");
    await fs.writeFile("views/ovh.hcl", 'view "ovh" {}');
    await fs.writeFile("README.md", "# Homelab");

    expect(await projectArchiveEntries(fs, "homelab")).toEqual([
      { path: "homelab/README.md", content: "# Homelab" },
      { path: "homelab/main.hcl", content: 'system "Homelab" {}' },
      { path: "homelab/views/ovh.hcl", content: 'view "ovh" {}' },
    ]);
  });

  it("keeps empty folders, and only those, as directory entries", async () => {
    await fs.writeFile("main.hcl", "");
    await fs.mkdir("docs");
    await fs.mkdir("views");
    await fs.writeFile("views/a.hcl", "");

    expect(
      (await projectArchiveEntries(fs, "p")).map((entry) => entry.path),
    ).toEqual(["p/docs/", "p/main.hcl", "p/views/a.hcl"]);
  });
});
