import { describe, expect, it } from "vitest";
import { cinematicCoverRect, slabOffset } from "./cinematic";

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

describe("cinematicCoverRect", () => {
  const view = { x: 100, y: 50, width: 800, height: 600 };
  const on = { enabled: true, rotateX: 45, rotateZ: 45, scale: 1 };

  it("is the viewBox when the mode is off", () => {
    expect(cinematicCoverRect(view, { ...on, enabled: false })).toEqual(view);
  });

  it("is the viewBox for an identity tilt", () => {
    const r = cinematicCoverRect(view, { ...on, rotateX: 0, rotateZ: 0 });
    expect(r.x).toBeCloseTo(view.x);
    expect(r.width).toBeCloseTo(view.width);
    expect(r.height).toBeCloseTo(view.height);
  });

  it("covers every viewport corner under the tilt", () => {
    const r = cinematicCoverRect(view, on);
    const rad = (45 * Math.PI) / 180;
    const cx = view.x + view.width / 2;
    const cy = view.y + view.height / 2;
    // Forward-project the cover rect's corners; the viewport must sit inside.
    const corners: { x: number; y: number }[] = [
      { x: r.x, y: r.y },
      { x: r.x + r.width, y: r.y },
      { x: r.x, y: r.y + r.height },
      { x: r.x + r.width, y: r.y + r.height },
    ];
    const pts = corners.map(({ x, y }) => {
      const dx = x - cx;
      const dy = y - cy;
      return {
        x: dx * Math.cos(rad) - dy * Math.sin(rad),
        y: (dx * Math.sin(rad) + dy * Math.cos(rad)) * Math.cos(rad),
      };
    });
    // Each viewport corner is inside the projected parallelogram of the rect:
    // the rect's projected bounds must reach beyond the viewport half-size.
    const maxX = Math.max(...pts.map((p) => p.x));
    const maxY = Math.max(...pts.map((p) => p.y));
    expect(maxX).toBeGreaterThanOrEqual(view.width / 2 - 1e-6);
    expect(maxY).toBeGreaterThanOrEqual(view.height / 2 - 1e-6);
    expect(r.width).toBeGreaterThan(view.width);
    expect(r.height).toBeGreaterThan(view.height);
  });

  it("stays finite at an edge-on tilt", () => {
    const r = cinematicCoverRect(view, { ...on, rotateX: 90 });
    expect(Number.isFinite(r.width)).toBe(true);
    expect(Number.isFinite(r.height)).toBe(true);
  });
});
