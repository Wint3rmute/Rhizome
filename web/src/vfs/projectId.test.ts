import { describe, expect, it } from "vitest";
import {
  isProjectId,
  movedPath,
  localProjectId,
  projectIdFromParams,
  projectParams,
  projectSlugOf,
  projectSubpage,
} from "./projectId";

describe("project ids", () => {
  it("puts browser-only and folder projects in the local namespace", () => {
    expect(localProjectId("drone")).toBe("local/drone");
  });

  it("splits an id into the route params and back", () => {
    expect(projectParams("mateusz/drone")).toEqual({
      namespace: "mateusz",
      project: "drone",
    });
    expect(projectIdFromParams({ namespace: "acme", project: "car" })).toBe(
      "acme/car",
    );
  });

  it("reads an id from before namespaces as a local one", () => {
    expect(projectParams("drone")).toEqual({
      namespace: "local",
      project: "drone",
    });
    expect(projectSlugOf("drone")).toBe("drone");
  });

  it("names the slug of a namespaced id", () => {
    expect(projectSlugOf("local/drone-system")).toBe("drone-system");
  });

  it("accepts only two non-empty parts as an id", () => {
    expect(isProjectId("local/drone")).toBe(true);
    expect(isProjectId("drone")).toBe(false);
    expect(isProjectId("local/")).toBe(false);
    expect(isProjectId("/drone")).toBe(false);
    expect(isProjectId("a/b/c")).toBe(false);
  });

  it("finds the page segment of a project URL", () => {
    expect(projectSubpage("/projects/local/drone/modeling/main.hcl")).toBe(
      "modeling",
    );
    expect(projectSubpage("/projects/acme/car/code")).toBe("code");
    expect(projectSubpage("/projects/local/drone")).toBeNull();
    expect(projectSubpage("/projects")).toBeNull();
    expect(projectSubpage("/")).toBeNull();
  });

  it("carries the rest of a project URL over to its new address", () => {
    expect(
      movedPath(
        "/projects/ada/drone/modeling/main.hcl",
        "ada/drone",
        "team/quad",
      ),
    ).toBe("/projects/team/quad/modeling/main.hcl");
    expect(movedPath("/projects/ada/drone", "ada/drone", "ada/quad")).toBe(
      "/projects/ada/quad",
    );
    // Encoded segments stay encoded.
    expect(movedPath("/projects/ada/drone/code", "ada/drone", "ada/x y")).toBe(
      "/projects/ada/x%20y/code",
    );
    // Under a base path.
    expect(
      movedPath("/app/projects/ada/drone/code", "ada/drone", "x/y", "/app"),
    ).toBe("/app/projects/x/y/code");
    // A path outside the old project just goes to the new one.
    expect(movedPath("/projects", "ada/drone", "team/quad")).toBe(
      "/projects/team/quad",
    );
  });
});
