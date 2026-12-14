import { describe, expect, it } from "vitest";
import { projectSections } from "./projectSections";
import type { Project } from "../vfs/types";

const project = (id: string): Project => ({
  id,
  name: id,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
});

describe("projectSections", () => {
  it("splits the list into yours, your groups' and the rest", () => {
    const sections = projectSections(
      [
        project("ada/drone"),
        project("team/car"),
        project("bob/boat"),
        project("ada/quad"),
      ],
      "ada",
      ["team"],
    );
    expect(sections).toEqual([
      {
        title: "Your projects",
        projects: [project("ada/drone"), project("ada/quad")],
      },
      { title: "Your groups' projects", projects: [project("team/car")] },
      { title: "Other projects you can see", projects: [project("bob/boat")] },
    ]);
  });

  it("leaves out empty sections", () => {
    expect(
      projectSections([project("bob/boat")], "ada", []).map((s) => s.title),
    ).toEqual(["Other projects you can see"]);
  });

  it("keeps one untitled list without an account", () => {
    expect(
      projectSections([project("local/drone"), project("local/car")], null, []),
    ).toEqual([
      { title: null, projects: [project("local/drone"), project("local/car")] },
    ]);
  });
});
