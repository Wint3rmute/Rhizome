import { describe, expect, it } from "vitest";
import { nameProblem } from "./modelNames";

describe("nameProblem", () => {
  it("refuses empty, slashed and taken names for every kind", () => {
    for (const kind of ["system", "definition", "port", "connection"]) {
      expect(nameProblem(kind, "  ", [])).toBe(`Give the ${kind} a name.`);
      expect(nameProblem(kind, "a/b", [])).toBe(
        `A ${kind} name cannot contain “/”.`,
      );
      expect(nameProblem(kind, " lan ", ["lan"])).toBe(
        `A ${kind} named “lan” already exists.`,
      );
    }
  });

  it("accepts a free name, trimmed", () => {
    expect(nameProblem("port", " eth ", ["wifi"])).toBeUndefined();
    expect(nameProblem("system", "lab", [])).toBeUndefined();
  });
});
