import { describe, expect, it } from "vitest";
import {
  centredTile,
  cornerSquare,
  crosshairPath,
  HAIRLINE,
  outlineRect,
  pinRect,
} from "./stroke";

const box = { x: 100, y: 200, width: 80, height: 40 };

describe("outlineRect", () => {
  it("runs along the box's own edges at offset 0", () => {
    expect(outlineRect(box)).toEqual(box);
  });

  it("keeps a frame's centre line a constant distance outside the box", () => {
    expect(outlineRect(box, 4.5)).toEqual({
      x: 95.5,
      y: 195.5,
      width: 89,
      height: 49,
    });
  });

  it("insets with a negative offset", () => {
    expect(outlineRect(box, -2)).toEqual({
      x: 102,
      y: 202,
      width: 76,
      height: 36,
    });
  });
});

describe("pinRect", () => {
  it("centres the square on its point", () => {
    const r = pinRect(10, 20, 7);
    expect(r.x + r.width / 2).toBe(10);
    expect(r.y + r.height / 2).toBe(20);
    expect(r.width).toBe(7);
    expect(r.height).toBe(7);
  });
});

describe("crosshairPath", () => {
  it("draws two strokes through the centre with four equal arms", () => {
    expect(crosshairPath(50, 50, 6)).toBe("M44 50H56M50 44V56");
  });
});

describe("cornerSquare", () => {
  const half = HAIRLINE / 2;

  it("covers the outline's outer half in the corner it sits in", () => {
    const r = cornerSquare(box, "top-right", 10);
    expect(r.x + r.width).toBe(box.x + box.width + half);
    expect(r.y).toBe(box.y - half);
    expect(r.width).toBe(10 + half);
  });

  it("mirrors for every corner", () => {
    const tl = cornerSquare(box, "top-left", 10);
    expect([tl.x, tl.y]).toEqual([box.x - half, box.y - half]);
    const br = cornerSquare(box, "bottom-right", 10);
    expect([br.x + br.width, br.y + br.height]).toEqual([
      box.x + box.width + half,
      box.y + box.height + half,
    ]);
  });
});

describe("centredTile", () => {
  it("draws a tile's lines through its middle, away from its edges", () => {
    expect(centredTile(100).linePosition).toBe(50);
  });

  it("starts a canvas-level tile half a tile early", () => {
    // Lines at offset + linePosition + k·size = k·size: world multiples.
    const { offset, linePosition } = centredTile(100);
    expect(offset + linePosition).toBe(0);
  });

  it("places a nested tile relative to its parent's shifted origin", () => {
    // The parent tile's origin is at world -parent/2; the nested tile's
    // lines must still land on world multiples of its own size.
    const parent = centredTile(90);
    const child = centredTile(30, 90);
    const firstLine = parent.offset + child.offset + child.linePosition;
    expect(firstLine % 30).toBe(0);
  });
});
