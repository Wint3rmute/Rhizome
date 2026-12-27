import type { Projection } from "rhizome";
import { describe, expect, it } from "vitest";
import { connectionRows, findViewConnection } from "./connectionVisibility";

const inSystem = (members: readonly number[]) => (index: number) =>
  members.includes(index);

describe("connectionRows", () => {
  const connection = (
    label: string,
    projection: Projection,
    hidden = false,
  ) => ({
    connection: 0,
    label,
    projection,
    hidden,
  });

  it("checks what is on the canvas and disables what cannot be", () => {
    const rows = connectionRows([
      connection("direct", "direct"),
      connection("nowhere", "omitted"),
      connection("projected", "projected"),
    ]);
    expect(rows).toEqual([
      { label: "direct", shown: true, projected: false, omitted: false },
      { label: "nowhere", shown: false, projected: false, omitted: true },
      { label: "projected", shown: true, projected: true, omitted: false },
    ]);
  });

  it("lets a hidden connection be shown again, unless it cannot be", () => {
    const rows = connectionRows([
      connection("direct", "direct", true),
      connection("nowhere", "omitted", true),
      connection("projected", "projected", true),
    ]);
    expect(rows).toEqual([
      { label: "direct", shown: false, projected: false, omitted: false },
      { label: "nowhere", shown: false, projected: false, omitted: true },
      { label: "projected", shown: false, projected: true, omitted: false },
    ]);
  });

  it("has one row for all connections of a name, sorted by name", () => {
    const rows = connectionRows([
      connection("zeta", "omitted"),
      connection("alpha", "omitted"),
      connection("zeta", "projected"),
      connection("zeta", "omitted"),
    ]);
    expect(rows).toEqual([
      { label: "alpha", shown: false, projected: false, omitted: true },
      { label: "zeta", shown: true, projected: true, omitted: false },
    ]);
  });
});

describe("findViewConnection", () => {
  // Two systems each declare their own `link`: components 0/1 are alpha's,
  // 2/3 are beta's.
  const alpha = { label: "link", from: 0, to: 1, system: "alpha" };
  const beta = { label: "link", from: 2, to: 3, system: "beta" };
  const other = { label: "other", from: 2, to: 3, system: "beta" };

  it("picks the connection of the open view's system, not the first one by name", () => {
    expect(
      findViewConnection([alpha, beta, other], "link", inSystem([2, 3])),
    ).toBe(beta);
  });

  it("falls back to the first by name when none is in the view's system", () => {
    expect(findViewConnection([alpha, beta], "link", inSystem([7]))).toBe(
      alpha,
    );
  });

  it("finds nothing for an unknown or empty label", () => {
    expect(
      findViewConnection([alpha], "nope", inSystem([0, 1])),
    ).toBeUndefined();
    expect(findViewConnection([alpha], null, inSystem([0, 1]))).toBeUndefined();
  });
});
