import { describe, expect, it } from "vitest";
import { definitionNameProblem } from "./definitionName";

describe("definitionNameProblem", () => {
  it("refuses empty names", () => {
    expect(definitionNameProblem("  ", [])).toContain("name");
    expect(definitionNameProblem("", [])).toBeDefined();
  });

  it("refuses names containing a slash", () => {
    expect(definitionNameProblem("a/b", [])).toContain("/");
  });

  it("refuses taken names", () => {
    expect(definitionNameProblem(" lan ", ["lan"])).toContain("already exists");
  });

  it("accepts a free name", () => {
    expect(definitionNameProblem("lan", ["wan"])).toBeUndefined();
  });

  it("accepts the current name when it is not listed as taken", () => {
    // Callers filter the open definition out of `taken`, so an unchanged
    // name is idle rather than an error.
    expect(definitionNameProblem("lan", [])).toBeUndefined();
  });
});
