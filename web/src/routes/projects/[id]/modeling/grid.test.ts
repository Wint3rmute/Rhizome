import { describe, expect, it } from "vitest";
import {
  buildGraduatedGridPatterns,
  GRID_BASE_SPACING,
  GRID_PLUS_ARM,
  GRID_GRADUATIONS,
  type GridGraduation,
} from "./grid";

describe("GRID_GRADUATIONS", () => {
  it("covers the 10/100 scales in increasing order", () => {
    expect(GRID_GRADUATIONS.map((g) => g.multiple)).toEqual([10, 100]);
  });

  it("makes each level more visible than the previous one", () => {
    // Every level is a hairline of the same weight (CanvasNode README); the
    // coarser one stands out by opacity alone.
    let previous: GridGraduation | undefined;
    for (const g of GRID_GRADUATIONS) {
      if (previous !== undefined) {
        expect(g.strokeWidth).toBeGreaterThanOrEqual(previous.strokeWidth);
        expect(g.strokeOpacity).toBeGreaterThan(previous.strokeOpacity);
      }
      previous = g;
    }
  });

  it("keeps every multiple aligned with the base spacing", () => {
    for (const g of GRID_GRADUATIONS) {
      expect(g.multiple % GRID_BASE_SPACING).toBe(0);
    }
  });
});

describe("buildGraduatedGridPatterns", () => {
  it("returns one pattern per graduation, finest first", () => {
    const patterns = buildGraduatedGridPatterns();
    expect(patterns.map((p) => p.size)).toEqual([10, 100]);
  });

  it("gives every pattern a unique prefixed id", () => {
    const patterns = buildGraduatedGridPatterns(
      GRID_GRADUATIONS,
      GRID_BASE_SPACING,
      "Demo",
    );
    expect(patterns.map((p) => p.id)).toEqual(["Demo-g10", "Demo-g100"]);
    expect(new Set(patterns.map((p) => p.id)).size).toBe(patterns.length);
  });

  it("chains each level's fill to the next-finest level", () => {
    const patterns = buildGraduatedGridPatterns();
    const [fine, mid] = patterns;
    expect(fine?.fill).toBeUndefined();
    expect(mid?.fill).toBe("Grid-g10");
  });

  it("passes each level's stroke through as a CSS color", () => {
    const patterns = buildGraduatedGridPatterns([
      {
        multiple: 10,
        strokeWidth: 1,
        strokeOpacity: 0.1,
        stroke: "var(--line)",
      },
      { multiple: 20, strokeWidth: 1, strokeOpacity: 0.1, stroke: "#ff0000" },
      { multiple: 40, strokeWidth: 1, strokeOpacity: 0.1 },
    ]);
    const [p10, p20, p40] = patterns;
    expect(p10?.stroke).toBe("var(--line)");
    expect(p20?.stroke).toBe("#ff0000");
    expect(p40?.stroke).toBeUndefined();
  });

  it("draws the design's two-level grid in the `grid-line` token", () => {
    // CanvasNode README: minor lines at 45% of `grid-line`, major lines in
    // `grid-line` (`--grid-line` is per-theme in app.css, so the grid can be
    // tuned without touching every other `--line` hairline).
    const [minor, major] = buildGraduatedGridPatterns();
    expect(minor?.stroke).toBe("var(--grid-line)");
    expect(minor?.strokeOpacity).toBe(0.45);
    expect(major?.stroke).toBe("var(--grid-line)");
    expect(major?.strokeOpacity).toBe(1);
  });

  it("sorts and deduplicates unsorted input", () => {
    const patterns = buildGraduatedGridPatterns([
      { multiple: 100, strokeWidth: 1, strokeOpacity: 0.2 },
      { multiple: 10, strokeWidth: 1, strokeOpacity: 0.05 },
      { multiple: 100, strokeWidth: 1, strokeOpacity: 0.2 },
      { multiple: 50, strokeWidth: 1, strokeOpacity: 0.1 },
    ]);
    expect(patterns.map((p) => p.size)).toEqual([10, 50, 100]);
  });

  it("rejects multiples that do not align with the base spacing", () => {
    expect(() =>
      buildGraduatedGridPatterns([
        { multiple: 10, strokeWidth: 1, strokeOpacity: 0.1 },
        { multiple: 25, strokeWidth: 1, strokeOpacity: 0.1 },
      ]),
    ).toThrow(/not a multiple of the base spacing/);
  });
});

describe("plus-marks (the grid crosshairs at major crossings)", () => {
  it("are drawn only by the coarsest level, at its line crossings", () => {
    const patterns = buildGraduatedGridPatterns();
    const coarsest = patterns[patterns.length - 1];
    expect(coarsest?.plusMarks).toBeDefined();
    for (const finer of patterns.slice(0, -1)) {
      expect(finer.plusMarks).toBeUndefined();
    }
  });

  it("reach GRID_PLUS_ARM along each line from the crossing", () => {
    const [pattern] = buildGraduatedGridPatterns([
      { multiple: 100, strokeWidth: 1, strokeOpacity: 1 },
    ]);
    const a = GRID_PLUS_ARM;
    // The tile's own lines run along its right and bottom edges, so the
    // crossing at (100, 100) gets its left and upper arms here; the arms
    // pointing right and down come from the neighbouring tiles' (0, 100)
    // and (100, 0) corners, so every crossing reads as a full cross.
    expect(pattern?.plusMarks).toBe(
      `M${String(100 - a)} 100H100V${String(100 - a)}` +
        `M0 100H${String(a)}` +
        `M100 0V${String(a)}`,
    );
  });
});
