import { describe, expect, it } from "vitest";
import { slabOffset } from "./cinematic";

describe("slabOffset", () => {
  it("points straight down at zero spin", () => {
    const { x, y } = slabOffset(10, 0);
    expect(x).toBeCloseTo(0, 10);
    expect(y).toBeCloseTo(10, 10);
  });

  it("points along +x at quarter spin", () => {
    const { x, y } = slabOffset(10, 90);
    expect(x).toBeCloseTo(10, 10);
    expect(y).toBeCloseTo(0, 10);
  });

  it("mirrors at negative spin", () => {
    const { x, y } = slabOffset(10, -90);
    expect(x).toBeCloseTo(-10, 10);
    expect(y).toBeCloseTo(0, 10);
  });

  it("splits evenly at half-quarter spin", () => {
    const { x, y } = slabOffset(10, 45);
    expect(x).toBeCloseTo(10 / Math.SQRT2, 10);
    expect(y).toBeCloseTo(10 / Math.SQRT2, 10);
  });

  it("collapses to zero at zero depth whatever the spin", () => {
    for (const spin of [-90, 0, 45, 90, 180]) {
      const { x, y } = slabOffset(0, spin);
      expect(x).toBeCloseTo(0, 10);
      expect(y).toBeCloseTo(0, 10);
    }
  });
});
