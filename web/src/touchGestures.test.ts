import { describe, expect, it } from "vitest";
import { pinchCamera, pressMoved } from "./touchGestures";

describe("pinchCamera", () => {
  const camera = { x: 100, y: 50, zoom: 1 };

  it("zooms around the midpoint between the fingers", () => {
    const next = pinchCamera(
      camera,
      [
        { x: 100, y: 100 },
        { x: 200, y: 100 },
      ],
      [
        { x: 50, y: 100 },
        { x: 250, y: 100 },
      ],
    );
    expect(next).toEqual({ x: 175, y: 100, zoom: 2 });
  });

  it("pans when both fingers move together", () => {
    const next = pinchCamera(
      camera,
      [
        { x: 100, y: 100 },
        { x: 200, y: 100 },
      ],
      [
        { x: 120, y: 130 },
        { x: 220, y: 130 },
      ],
    );
    expect(next).toEqual({ x: 80, y: 20, zoom: 1 });
  });

  it("stops at the zoom limit without drifting", () => {
    const next = pinchCamera(
      { ...camera, zoom: 16 },
      [
        { x: 90, y: 100 },
        { x: 110, y: 100 },
      ],
      [
        { x: 50, y: 100 },
        { x: 150, y: 100 },
      ],
    );
    expect(next).toEqual({ x: 100, y: 50, zoom: 16 });
  });
});

describe("pressMoved", () => {
  it("lets a finger wobble before it counts as a drag", () => {
    expect(pressMoved({ x: 0, y: 0 }, { x: 4, y: 4 })).toBe(false);
    expect(pressMoved({ x: 0, y: 0 }, { x: 9, y: 0 })).toBe(true);
  });
});
