import { describe, expect, it } from "vitest";
import { formatPageTitle, pageLabelForPath } from "./pageTitle";

describe("pageLabelForPath", () => {
  it("names each workspace page after the shared workspace list", () => {
    expect(pageLabelForPath("/projects/local/drone/overview")).toBe("Overview");
    expect(pageLabelForPath("/projects/local/drone/modeling")).toBe("Modeling");
    expect(pageLabelForPath("/projects/local/drone/modeling/main.hcl")).toBe(
      "Modeling",
    );
    expect(pageLabelForPath("/projects/local/drone/inventory")).toBe(
      "Inventory",
    );
    expect(pageLabelForPath("/projects/local/drone/inventory/battery")).toBe(
      "Inventory",
    );
    expect(pageLabelForPath("/projects/local/drone/flows")).toBe("Flows");
    expect(pageLabelForPath("/projects/local/drone/connections")).toBe(
      "Connections",
    );
    expect(pageLabelForPath("/projects/local/drone/connections/radio/")).toBe(
      "Connections",
    );
    expect(pageLabelForPath("/projects/local/drone/code")).toBe("Code");
    expect(pageLabelForPath("/projects/local/drone/history")).toBe("History");
    expect(pageLabelForPath("/projects/local/drone/threads")).toBe("Threads");
    expect(
      pageLabelForPath("/projects/local/drone/flows/mission/overview"),
    ).toBe("Flows");
  });

  it("returns null off project pages and for unknown segments", () => {
    expect(pageLabelForPath("/projects")).toBeNull();
    expect(pageLabelForPath("/projects/local/drone")).toBeNull();
    // A project called "code" is not the Code page.
    expect(pageLabelForPath("/projects/local/code")).toBeNull();
    expect(pageLabelForPath("/projects/local/drone/embed/main.hcl")).toBeNull();
    expect(pageLabelForPath("/projects/local/drone/nope")).toBeNull();
    expect(pageLabelForPath("/book-example")).toBeNull();
    expect(pageLabelForPath("/")).toBeNull();
  });
});

describe("formatPageTitle", () => {
  it("reads Rhizome: <project> - <page> on workspace pages", () => {
    expect(formatPageTitle("Drone", "Inventory")).toBe(
      "Rhizome: Drone - Inventory",
    );
  });

  it("falls back to the project when the page is unknown", () => {
    expect(formatPageTitle("Drone", null)).toBe("Rhizome: Drone");
  });

  it("falls back to bare Rhizome with no project", () => {
    expect(formatPageTitle(null, null)).toBe("Rhizome");
    expect(formatPageTitle(null, "Inventory")).toBe("Rhizome");
  });
});
