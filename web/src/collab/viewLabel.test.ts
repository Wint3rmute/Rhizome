import { describe, expect, it } from "vitest";
import { viewLabel } from "./viewLabel";

describe("viewLabel", () => {
  it("names the page and what it has open", () => {
    expect(
      viewLabel("/projects/local/drone/modeling/drone.hcl", "local/drone"),
    ).toBe("Modeling › drone.hcl");
    expect(
      viewLabel("/projects/ada/drone/code/views/top%20level.hcl", "ada/drone"),
    ).toBe("Code › views/top level.hcl");
    expect(viewLabel("/projects/ada/drone/overview", "ada/drone")).toBe(
      "Overview",
    );
    expect(
      viewLabel("/app/projects/ada/drone/flows/", "ada/drone", "/app"),
    ).toBe("Flows");
  });

  it("says nothing for other pages and other projects", () => {
    expect(viewLabel("/projects/ada/drone/embed/x", "ada/drone")).toBeNull();
    expect(viewLabel("/projects/ada/rover/overview", "ada/drone")).toBeNull();
    expect(viewLabel("/projects", "ada/drone")).toBeNull();
  });
});
