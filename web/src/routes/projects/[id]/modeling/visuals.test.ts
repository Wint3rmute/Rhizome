import { describe, expect, it } from "vitest";
import {
  BORDER_OPTIONS,
  borderStyleToDasharray,
  borderStyleToSvg,
  COLOR_OPTIONS,
  colorToSvgStroke,
  DEFAULT_COLOR,
  DEFAULT_FONT,
  FONT_OPTIONS,
  fontStyleToSvg,
  isColorOption,
  isFontStyle,
} from "./visuals";

describe("colorToSvgStroke", () => {
  it("maps model colors to their per-theme palette tokens", () => {
    expect(colorToSvgStroke("blue")).toBe("var(--blue)");
    expect(colorToSvgStroke("amber")).toBe("var(--amber)");
    expect(colorToSvgStroke("magenta")).toBe("var(--magenta)");
  });

  it("offers exactly the seven model colors, in palette order", () => {
    expect(COLOR_OPTIONS).toEqual([
      "blue",
      "teal",
      "green",
      "amber",
      "red",
      "violet",
      "magenta",
    ]);
  });

  it("draws anything else uncolored: hex, CSS names and the 0.16 names", () => {
    // The compiler refuses them (E023); a stale value must not leak into CSS.
    for (const c of ["#ff0000", "rebeccapurple", "primary", "warning"]) {
      expect(colorToSvgStroke(c)).toBeUndefined();
    }
  });

  it("returns undefined for no color", () => {
    expect(colorToSvgStroke(undefined)).toBeUndefined();
    expect(colorToSvgStroke("")).toBeUndefined();
  });

  it("maps the explicit default to no stroke", () => {
    expect(colorToSvgStroke(DEFAULT_COLOR)).toBeUndefined();
  });

  it("guards theme tokens and font styles", () => {
    expect(isColorOption("teal")).toBe(true);
    expect(isColorOption("warning")).toBe(false);
    expect(isColorOption(DEFAULT_COLOR)).toBe(false);
    expect(isColorOption("#ff0000")).toBe(false);
    expect(isFontStyle("bold")).toBe(true);
    expect(isFontStyle(DEFAULT_FONT)).toBe(false);
    expect(isFontStyle("fancy")).toBe(false);
  });
});

// Maps a border style to an SVG stroke dash-array.
describe("borderStyleToDasharray", () => {
  it("maps solid (and unknown values) to no dash array", () => {
    expect(borderStyleToDasharray("solid")).toBeUndefined();
    expect(borderStyleToDasharray(undefined)).toBeUndefined();
    expect(borderStyleToDasharray("blobby")).toBeUndefined();
  });

  it("maps dashed and dotted to dash arrays", () => {
    expect(borderStyleToDasharray("dashed")).toBe("6 4");
    expect(borderStyleToDasharray("dotted")).toBe("1.5 3");
  });

  // The picker's options are one list, next to the mapping they feed: the
  // border enum is closed, so a fourth option here would have no mapping.
  it("offers exactly the border styles it can render", () => {
    expect([...BORDER_OPTIONS]).toEqual(["solid", "dashed", "dotted"]);
    for (const option of BORDER_OPTIONS) {
      expect(
        option === "solid" || borderStyleToDasharray(option) !== undefined,
      ).toBe(true);
    }
  });

  // Same for fonts, except the default is not a `FontStyle` at all — it is
  // the "no presentation" value, and it is the first option so a component
  // with no font set lands on it.
  it("offers exactly the font styles it can render, default first", () => {
    expect([...FONT_OPTIONS]).toEqual([
      DEFAULT_FONT,
      "bold",
      "italic",
      "underline",
    ]);
    for (const option of FONT_OPTIONS) {
      if (option === DEFAULT_FONT) continue;
      expect(isFontStyle(option)).toBe(true);
      expect(Object.keys(fontStyleToSvg(option)).length).toBe(1);
    }
  });
});

describe("fontStyleToSvg", () => {
  it("returns empty presentation for the default / unknown", () => {
    expect(fontStyleToSvg(undefined)).toEqual({});
    expect(fontStyleToSvg(DEFAULT_FONT)).toEqual({});
    expect(fontStyleToSvg("fancy")).toEqual({});
  });

  it("maps bold, italic, and underline", () => {
    expect(fontStyleToSvg("bold")).toEqual({ fontWeight: "bold" });
    expect(fontStyleToSvg("italic")).toEqual({ fontStyle: "italic" });
    expect(fontStyleToSvg("underline")).toEqual({
      textDecoration: "underline",
    });
  });
});

describe("borderStyleToSvg", () => {
  it("combines a token color and border into stroke + dasharray", () => {
    expect(borderStyleToSvg({ color: "violet", border: "dashed" })).toEqual({
      dasharray: "6 4",
      stroke: "var(--violet)",
    });
  });

  it("defaults stroke to undefined when no color is set", () => {
    expect(borderStyleToSvg({ border: "dotted" })).toEqual({
      dasharray: "1.5 3",
      stroke: undefined,
    });
  });

  it("maps explicit defaults to no stroke and no dash array", () => {
    expect(borderStyleToSvg({ color: DEFAULT_COLOR, border: "solid" })).toEqual(
      {
        dasharray: undefined,
        stroke: undefined,
      },
    );
  });
});
