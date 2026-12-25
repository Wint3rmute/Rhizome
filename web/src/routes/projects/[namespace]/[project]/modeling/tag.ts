// The small texts on a diagram: the name tags of ports and connections
// (DiagramTag) and the caption under a connection's name (DiagramCaption).
// Their sizes live here, so that a layout can keep room for one, or keep
// something else clear of it, before anything is drawn.

/** Size of a tag's text, the space on either side of it, the box's height. */
export const TAG = { font: 9, padding: 4, height: 13 };
/** The icon in front of a name, and the space after it. */
export const TAG_ICON = { size: 9, gap: 3 };
/**
 * The caption: how far below the middle of the name it starts, its height,
 * which is also the size of its icons, the space between its parts, and how
 * far it stays from the middle when it stands beside it.
 */
export const CAPTION = { top: 8.5, height: 10, gap: 3, aside: 5 };

/** A piece of a caption: an icon, words, or an icon with words. */
export interface CaptionPart {
  /** Lucide name. */
  icon?: string;
  text?: string;
  /** The words are a name from the model, set like every other name. */
  mono?: boolean;
  tone?: "success" | "warning";
}

/** Width of a letter in JetBrains Mono, as a share of the font size. */
const MONO_GLYPH_EM = 0.6;
/** Width to allow for a letter of the interface font, at the size of a tag. */
const SANS_GLYPH = 4.6;

/** Width of a name set in `fontPx`. Exact, unless a fallback font stands in. */
export function monoWidth(text: string, fontPx: number = TAG.font): number {
  return text.length * fontPx * MONO_GLYPH_EM;
}

const TAG_GLYPH = monoWidth("x");

/** Width of the tag drawn for `label`, without an icon. */
export function tagWidth(label: string): number {
  return label.length * TAG_GLYPH + 2 * TAG.padding;
}

export function captionWidth(parts: readonly CaptionPart[]): number {
  const pieces = parts.flatMap(({ icon, text, mono }) => [
    ...(icon ? [CAPTION.height] : []),
    ...(text ? [mono ? monoWidth(text) : text.length * SANS_GLYPH] : []),
  ]);
  return pieces.reduce(
    (width, piece, i) => width + (i && CAPTION.gap) + piece,
    0,
  );
}

/** `text` as it fits into `room`, keeping its start or its end. */
export function shorten(
  text: string,
  room: number,
  fontPx: number = TAG.font,
  keep: "start" | "end" = "start",
): string {
  const glyphs = Math.max(1, Math.floor(room / monoWidth("x", fontPx) + 1e-6));
  if (text.length <= glyphs) return text;
  return keep === "start"
    ? text.slice(0, glyphs - 1) + "…"
    : "…" + text.slice(text.length - glyphs + 1);
}
