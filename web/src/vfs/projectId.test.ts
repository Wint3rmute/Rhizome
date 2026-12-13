import { describe, expect, it } from "vitest";
import {
  isProjectId,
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
});
