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

  it("are drawn as thick as the grid lines they sit on", () => {
    for (const p of buildGraduatedGridPatterns()) {
      expect(p.plusStrokeWidth).toBe(p.strokeWidth);
    }
  });

  it("draw a whole cross with equal arms in the middle of the tile", () => {
    const [pattern] = buildGraduatedGridPatterns([
      { multiple: 100, strokeWidth: 1, strokeOpacity: 1 },
    ]);
    const a = GRID_PLUS_ARM;
    // One crossing per tile, at its middle: nothing of the cross touches the
    // tile's edges, so the pattern's clip never eats half of a stroke or an
    // arm (which made the cross read longer to the right and bottom).
    expect(pattern?.plusMarks).toBe(
      `M${String(50 - a)} 50H${String(50 + a)}` +
        `M50 ${String(50 - a)}V${String(50 + a)}`,
    );
  });
});

/**
 * World positions of one level's lines, following the pattern chain the
 * way SVG does: the coarsest tile is placed on the canvas at its `offset`,
 * every finer one at its `offset` inside the next-coarser tile.
 */
function worldLinePositions(
  patterns: ReturnType<typeof buildGraduatedGridPatterns>,
  level: number,
  upTo: number,
): number[] {
  let origin = 0;
  for (let i = patterns.length - 1; i >= level; i--) {
    origin += patterns[i]?.offset ?? 0;
  }
  const p = patterns[level];
  if (p === undefined) return [];
  const lines: number[] = [];
  for (let x = origin + p.linePosition; x <= upTo; x += p.size) {
    if (x >= 0) lines.push(x);
  }
  return lines;
}

describe("line placement (pixel-exact grid)", () => {
  it("keeps every stroke inside its tile, never on an edge", () => {
    for (const p of buildGraduatedGridPatterns()) {
      const halfStroke = p.strokeWidth / 2;
      expect(p.linePosition - halfStroke).toBeGreaterThan(0);
      expect(p.linePosition + halfStroke).toBeLessThan(p.size);
    }
  });

  it("keeps the plus-marks' arms and stroke inside the coarsest tile", () => {
    const patterns = buildGraduatedGridPatterns();
    const coarsest = patterns[patterns.length - 1];
    expect(coarsest).toBeDefined();
    if (coarsest === undefined) return;
    expect(
      coarsest.linePosition - GRID_PLUS_ARM - coarsest.plusStrokeWidth / 2,
    ).toBeGreaterThan(0);
  });

  it("puts each level's lines on world multiples of its spacing", () => {
    const patterns = buildGraduatedGridPatterns();
    patterns.forEach((p, level) => {
      const lines = worldLinePositions(patterns, level, 1000);
      expect(lines.length).toBeGreaterThan(0);
      for (const x of lines) expect(x % p.size).toBe(0);
    });
  });

  it("stays aligned when a coarser spacing is not an even multiple", () => {
    // 30 / 2 = 15 is not a multiple of 10: the chain must still line up.
    const patterns = buildGraduatedGridPatterns([
      { multiple: 10, strokeWidth: 1, strokeOpacity: 0.1 },
      { multiple: 30, strokeWidth: 1, strokeOpacity: 0.5 },
      { multiple: 90, strokeWidth: 1, strokeOpacity: 1 },
    ]);
    patterns.forEach((p, level) => {
      for (const x of worldLinePositions(patterns, level, 900)) {
        expect(x % p.size).toBe(0);
      }
    });
  });
});
