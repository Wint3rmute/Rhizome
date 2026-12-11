import { describe, expect, it } from "vitest";
import { textRunBox, type TextRun } from "./textRunBox";

// A run of fixed-advance glyphs, laid out left to right from `x`.
function run(x: number, chars: number, advance = 10): TextRun {
  return {
    getNumberOfChars: () => chars,
    getExtentOfChar: (i) => ({
      x: x + i * advance,
      y: 5,
      width: advance,
      height: 20,
    }),
  };
}

describe("textRunBox", () => {
  it("hugs only the run's own glyphs", () => {
    // `M920Q` in "# `M920Q` Lenovo Thinkcentre": five glyphs from x=100.
    // WebKit's getBBox on this tspan reports the whole note instead; the
    // marker must not, so the box comes from the glyph extents alone.
    expect(textRunBox(run(100, 5))).toEqual({
      x: 100,
      y: 5,
      width: 50,
      height: 20,
    });
  });

  it("covers glyphs whatever order they are laid out in (RTL runs)", () => {
    const rtl: TextRun = {
      getNumberOfChars: () => 3,
      getExtentOfChar: (i) => ({
        x: 120 - i * 10,
        y: 0,
        width: 10,
        height: 10,
      }),
    };
    expect(textRunBox(rtl)).toEqual({ x: 100, y: 0, width: 30, height: 10 });
  });

  it("returns null for an empty or unmeasurable run", () => {
    expect(textRunBox(run(0, 0))).toBeNull();
    const hidden: TextRun = {
      getNumberOfChars: () => 2,
      getExtentOfChar: () => {
        throw new Error("InvalidStateError");
      },
    };
    expect(textRunBox(hidden)).toBeNull();
  });
});
