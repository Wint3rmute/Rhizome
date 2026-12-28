// Pure helpers mapping a component's model-level visual attributes (color,
// border, font) to concrete SVG presentation values. Kept dependency-free so
// the interactive canvas and the static/embed renderer share one source of
// truth, and so each mapping is unit-testable in isolation.
import type { SceneTone } from "rhizome";

export type BorderStyle = "solid" | "dashed" | "dotted";
export type FontStyle = "bold" | "italic" | "underline";

// Explicit "no value" sentinels the inspector sends for its reset options
// (and the read model normalizes to). `undefined` means "untouched" on the
// wire and empty strings predate the inspector, so neither can spell a
// clear — these do. The stored types keep `(string & {})` because a model
// read from disk can hold anything; the compiler refuses a color outside the
// palette (W024) and the renderer draws it uncolored.
export const DEFAULT_COLOR = "default";
export const DEFAULT_FONT = "unstyled";

export type ComponentColor = ColorOption | typeof DEFAULT_COLOR | (string & {});
export type ComponentFont = FontStyle | typeof DEFAULT_FONT | (string & {});

// The model palette (SPEC.md §2.3): the closed set of component colors, in
// palette order. Each is a per-theme token (`--blue`, …, in design/tokens.json),
// so the drawn color follows the theme. They are only ever a 1px line (outline
// and icon), never a fill, and are separate from the status colors.
export const COLOR_OPTIONS = [
  "blue",
  "teal",
  "green",
  "amber",
  "red",
  "violet",
  "magenta",
] as const;

export type ColorOption = (typeof COLOR_OPTIONS)[number];

// The border styles offered by the inspector, in the order they are presented.
// A closed enum with no separate "clear" option: `"solid"` is itself the
// default, and `borderStyleToDasharray` maps it to no dash array — the same
// rendering an unset border gets, so a reset needs no separate option.
export const BORDER_OPTIONS = [
  "solid",
  "dashed",
  "dotted",
] as const satisfies readonly BorderStyle[];

// The font choices offered by the inspector. Unlike the other two this one
// leads with the default, because `DEFAULT_FONT` is not a `FontStyle` at all
// — it is the explicit spelling of "no presentation", and a component with no
// `font` attribute has to land on it.
export const FONT_OPTIONS = [
  DEFAULT_FONT,
  "bold",
  "italic",
  "underline",
] as const satisfies readonly (FontStyle | typeof DEFAULT_FONT)[];

export interface ComponentVisuals {
  color?: string | undefined;
  border?: string | undefined;
  font?: string | undefined;
}

export interface SvgBorder {
  /** SVG `stroke-dasharray` value, or undefined for a solid border. */
  dasharray?: string | undefined;
  /** Stroke color; falls back to the default base-content grey when unset. */
  stroke?: string | undefined;
}

export interface SvgFont {
  fontWeight?: string;
  fontStyle?: string;
  textDecoration?: string;
}

export function isColorOption(c: string): c is ColorOption {
  return (COLOR_OPTIONS as readonly string[]).includes(c);
}

export function isFontStyle(f: string): f is FontStyle {
  return f === "bold" || f === "italic" || f === "underline";
}

/**
 * Narrows a stored border attribute to the closed enum. Anything else — an
 * absent attribute, the empty string hand-written HCL predates, a typo —
 * reads as `"solid"`, which is also what `borderStyleToDasharray` renders an
 * unset border as, so the fallback and the rendering agree.
 *
 * Lives next to the enum rather than in each reader: the read model and the
 * Inventory's style controls both need it, and a picker whose `value` is not
 * one of its own options selects nothing.
 */
export function toBorderStyle(border: string | undefined): BorderStyle {
  return border === "dashed" || border === "dotted" ? border : "solid";
}

// Maps a stored color to an SVG stroke value: a model color becomes its
// palette token (so it follows the theme). Anything else — no color, the
// explicit default, or a value the compiler refuses — maps to no stroke, and
// the renderer draws the uncolored outline.
export function colorToSvgStroke(color?: string): string | undefined {
  return color && isColorOption(color) ? `var(--${color})` : undefined;
}

// Maps a border style to an SVG stroke dash-array. Solid (and any unknown
// value) returns undefined so the renderer keeps its default solid stroke.
export function borderStyleToDasharray(border?: string): string | undefined {
  switch (border) {
    case undefined:
    case "solid":
      return undefined;
    case "dashed":
      return "6 4";
    case "dotted":
      return "1.5 3";
    default:
      return undefined;
  }
}

// Maps a single-word font token to SVG text-presentation values.
export function fontStyleToSvg(font?: string): SvgFont {
  switch (font) {
    case undefined:
    case "unstyled":
      return {};
    case "bold":
      return { fontWeight: "bold" };
    case "italic":
      return { fontStyle: "italic" };
    case "underline":
      return { textDecoration: "underline" };
    default:
      return {};
  }
}

/** Convenience union of the border mappings for a component's visuals. */
export function borderStyleToSvg(visuals: ComponentVisuals): SvgBorder {
  return {
    dasharray: borderStyleToDasharray(visuals.border),
    stroke: colorToSvgStroke(visuals.color),
  };
}

/** The colour that each tone of a connection, a line or a caption has. */
export const TONE_COLORS: Record<SceneTone, string> = {
  accent: "var(--accent)",
  success: "var(--success)",
  warning: "var(--warning)",
};
