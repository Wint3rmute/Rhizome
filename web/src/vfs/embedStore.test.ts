import { describe, expect, it } from "vitest";
import { EmbedProjectStore, embedProjectIdOf } from "./embedStore";
import { openProjectFs } from "./fs";
import { fakeEmbedView } from "../testing/fakeEmbedServer";

describe("EmbedProjectStore", () => {
  it("holds what the link shows under the page's project id", async () => {
    const store = new EmbedProjectStore("ada/old-drone", fakeEmbedView());
    expect(store.error).toBeNull();
    expect(store.diagramPath).toBe("drone.hcl");
    const [project] = await store.listProjects();
    expect(project).toMatchObject({ id: "ada/old-drone", name: "Drone" });
    const fs = openProjectFs(store, "ada/old-drone");
    expect(await fs.readFile("views/drone.hcl")).toContain('view "drone"');
    expect(await fs.readFile("main.hcl")).toContain('system "q"');
    await expect(fs.readFile("docs/q.md")).rejects.toThrow();
  });

  it("refuses every change", async () => {
    const store = new EmbedProjectStore("ada/drone", fakeEmbedView());
    const fs = openProjectFs(store, "ada/drone");
    await expect(fs.writeFile("main.hcl", "")).rejects.toThrow("read-only");
    await expect(store.createProject()).rejects.toThrow("read-only");
  });

  it("lists nothing for a link that does not work, and says why", async () => {
    const store = new EmbedProjectStore("ada/drone", null, "revoked");
    expect(store.error).toBe("revoked");
    expect(await store.listProjects()).toEqual([]);
  });
});

describe("embedProjectIdOf", () => {
  it("reads the project of an embed page's path", () => {
    expect(embedProjectIdOf("/projects/ada/drone/embed/drone.hcl")).toBe(
      "ada/drone",
    );
    expect(embedProjectIdOf("/base/projects/ada/drone/embed")).toBe(
      "ada/drone",
    );
    expect(embedProjectIdOf("/projects/ada/drone/explore/drone")).toBeNull();
  });
});
