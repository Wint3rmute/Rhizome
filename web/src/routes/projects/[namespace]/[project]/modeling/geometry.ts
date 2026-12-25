// Pure geometry helpers for the diagrams canvas (web/src/routes/views/
// ModelingPage.svelte). Deliberately has zero Svelte/DOM dependency, so it can be
// unit tested directly (see geometry.test.ts) without mounting a component.
// Markdown measuring comes from the equally DOM-free `annotationMarkdown`.
import {
  ANNOTATION_MD_INDENT_PX,
  annotationSvgLines,
  annotationSvgLineText,
} from "./annotationMarkdown";
import { PIN_SIZE, pinRect } from "./primitives/stroke";
import { TAG } from "./tag";

// Where a node's label is positioned within its box.
export type TextAlign = "center" | "top-center" | "top-left";

// How large a node's label is drawn, per view. "medium" is the default.
export type FontSize = "small" | "medium" | "large" | "xl";

/** Every label font size, smallest first (the inspector's order). */
export const FONT_SIZES: readonly FontSize[] = [
  "small",
  "medium",
  "large",
  "xl",
];

export const DEFAULT_FONT_SIZE: FontSize = "medium";

// ── Node label sizes ────────────────────────────────────────────────────────
// Tuning knobs. Every size is a multiplier on the base, so "medium" (1) is the
// size every label was drawn at before font sizes existed and files without
// `font_size` look the same as they always did.

/** Label font size at "medium", in world units. */
export const NODE_FONT_BASE_PX = 13;

/** Label font size per `font_size`, as a multiplier on NODE_FONT_BASE_PX. */
export const NODE_FONT_SCALE: Record<FontSize, number> = {
  small: 0.85,
  medium: 1,
  large: 1.6,
  xl: 2.5,
};

/** Icon size (and the spacing around it) per `font_size`, as a multiplier on
 * the medium icon. Kept apart from NODE_FONT_SCALE so the icon can grow
 * slower or faster than the text; by default it follows the text. */
export const NODE_ICON_SCALE: Record<FontSize, number> = { ...NODE_FONT_SCALE };

/** The label's font size in world units; `undefined` means the default. */
export function nodeFontSizePx(size: FontSize | undefined): number {
  return NODE_FONT_BASE_PX * NODE_FONT_SCALE[size ?? DEFAULT_FONT_SIZE];
}

export interface Point {
  x: number;
  y: number;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

// Whether a connection leaves/enters its endpoints horizontally (via the
// left/right side, jogging vertically in the middle — for boxes that are
// mostly side-by-side) or vertically (via the top/bottom side, jogging
// horizontally in the middle — for boxes that are mostly stacked).
export type ConnectionOrientation = "horizontal" | "vertical";
export type ConnectionSide = "top" | "bottom" | "left" | "right";

// A view annotation as stored in persisted layouts (the structural subset
// both rhizome-wasm's Annotation and DiagramStaticAnnotation share).
export interface AnnotationLike {
  text: string;
  x: number;
  y: number;
  scale?: number;
}

// Base font size (px at 1x scale) and line step for view annotation text.
// Shared by annotationBounds below and every SVG renderer so metrics,
// hit-testing and the visible text can never drift apart.
export const ANNOTATION_FONT_SIZE = 12;
export const ANNOTATION_LINE_HEIGHT = 16;
// Average advance of one annotation glyph at 1x scale, measured from the
// rendered 12px system-ui text (~5.9px). Overestimating it inflates the fitted
// zoom, so it's kept close to the measured value.
const ANNOTATION_GLYPH_WIDTH = 6;

// Floor for annotation font scale: neither the corner-drag resize nor the
// inspector number input may collapse a note to nothing.
export const MIN_ANNOTATION_SCALE = 0.5;
// Ceiling for annotation font scale: a shared sanity bound for both edit
// paths so a stray input can't blow a note up to billboard size.
export const MAX_ANNOTATION_SCALE = 100;

// Clamp an annotation scale to [0.5, 100] and round to 2 decimals, so
// persisted `views/*.hcl` never accumulates float dust (e.g. 1.3333333 from
// a fractional-zoom drag). Both edit paths (drag + inspector) funnel here.
export function normalizeAnnotationScale(scale: number): number {
  return Math.min(
    MAX_ANNOTATION_SCALE,
    Math.max(MIN_ANNOTATION_SCALE, Math.round(scale * 100) / 100),
  );
}

// Extent box of a view annotation's text, measured from *rendered* Markdown
// (syntax stripped via `annotationSvgLines`) so `**bold**` meters as 4 chars,
// using the same geometry constants as the interactive canvas's hit-testing
// (see annotationHitBox in ModelingPage.svelte): ~6px per char at 1x scale,
// 16px line height, 14px horizontal / 8px vertical padding, 40px minimum
// width. "Zoom to fill" and the static renderers use this so a far-away
// annotation is never clipped out of the fitted viewport.
export function annotationBounds(ann: AnnotationLike): Box {
  const scale = ann.scale ?? 1;
  const lines = annotationSvgLines(ann.text);
  const width = Math.max(
    ...lines.map(
      (l) =>
        (l.indent ?? 0) * ANNOTATION_MD_INDENT_PX * scale +
        annotationSvgLineText(l).length *
          ANNOTATION_GLYPH_WIDTH *
          (l.size ?? 1) *
          scale +
        14,
    ),
    40,
  );
  const height = lines.length * ANNOTATION_LINE_HEIGHT * scale + 8;
  return {
    x: ann.x - 4,
    y: ann.y - ANNOTATION_LINE_HEIGHT * scale,
    width,
    height,
  };
}

// Identifies which edge or corner of a node is being dragged for resizing.
export type ResizeHandle =
  | "top"
  | "bottom"
  | "left"
  | "right"
  | "top-left"
  | "top-right"
  | "bottom-left"
  | "bottom-right";

// Nodes can't be resized smaller than this (world units), so a node never
// shrinks into an unusable sliver. Used by computeResizedBox below.
export const MIN_NODE_SIZE = 40;

// Inset from a node's edges for the two top-aligned TextAlign variants, in
// world units.
export const TEXT_ALIGN_PADDING = 8;

// Clamps `child`'s position (and, if it doesn't fit, its size) so it stays
// fully inside `parent`, inset by `margin` on all sides (or by `topMargin`
// specifically on top, if given — e.g. to reserve room for the parent's
// own title text, which is rendered near the top of its box; see
// textPosition() below). Used wherever the child's top-left corner is
// free to move (drag, initial placement, cascading after the parent
// moves).
export function clampWithin(
  child: Box,
  parent: Box,
  margin: number,
  topMargin: number = margin,
): Box {
  const innerX = parent.x + margin;
  const innerY = parent.y + topMargin;
  const innerWidth = Math.max(0, parent.width - margin * 2);
  const innerHeight = Math.max(0, parent.height - margin - topMargin);

  const width = Math.min(child.width, innerWidth);
  const height = Math.min(child.height, innerHeight);

  const x = Math.min(Math.max(child.x, innerX), innerX + innerWidth - width);
  const y = Math.min(Math.max(child.y, innerY), innerY + innerHeight - height);

  return { x, y, width, height };
}

// Computes a new bounding box by applying pointer deltas to a specified edge or corner handle.
export function computeResizedBox(
  startBox: Box,
  handle: ResizeHandle,
  deltaX: number,
  deltaY: number,
  minSize: number = MIN_NODE_SIZE,
): Box {
  let { x, y, width, height } = startBox;

  // Horizontal resizing
  if (
    handle === "right" ||
    handle === "top-right" ||
    handle === "bottom-right"
  ) {
    width = Math.max(minSize, startBox.width + deltaX);
  } else if (
    handle === "left" ||
    handle === "top-left" ||
    handle === "bottom-left"
  ) {
    const rawWidth = startBox.width - deltaX;
    if (rawWidth < minSize) {
      width = minSize;
      x = startBox.x + (startBox.width - minSize);
    } else {
      width = rawWidth;
      x = startBox.x + deltaX;
    }
  }

  // Vertical resizing
  if (
    handle === "bottom" ||
    handle === "bottom-left" ||
    handle === "bottom-right"
  ) {
    height = Math.max(minSize, startBox.height + deltaY);
  } else if (
    handle === "top" ||
    handle === "top-left" ||
    handle === "top-right"
  ) {
    const rawHeight = startBox.height - deltaY;
    if (rawHeight < minSize) {
      height = minSize;
      y = startBox.y + (startBox.height - minSize);
    } else {
      height = rawHeight;
      y = startBox.y + deltaY;
    }
  }

  return { x, y, width, height };
}

// Bounding box (union) enclosing every box in `boxes`. Used to find a
// multi-selection's combined extent for group-resize.
export function unionBox(boxes: Box[]): Box {
  if (boxes.length === 0) {
    // Math.min/max of an empty array is +/-Infinity, which would silently
    // produce NaN/Infinity geometry instead of a clear failure — every
    // current call site already guards against calling this with no
    // boxes, so reaching here indicates a bug at the call site.
    throw new Error("unionBox: boxes must be non-empty");
  }
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  const right = Math.max(...boxes.map((b) => b.x + b.width));
  const bottom = Math.max(...boxes.map((b) => b.y + b.height));
  return { x, y, width: right - x, height: bottom - y };
}

// Expands `box` outward by `margin` on the left/right/bottom and by
// `topMargin` on top (defaults to `margin`, mirroring clampWithin's
// symmetry). This is the inverse of clampWithin's inset: a newly placed
// parent surrounds its already-placed descendants with the same padding
// children are later clamped to, so the follow-up reclampChildren is a
// no-op instead of squishing them into a default-sized box.
export function expandBox(
  box: Box,
  margin: number,
  topMargin: number = margin,
): Box {
  return {
    x: box.x - margin,
    y: box.y - topMargin,
    width: box.width + margin * 2,
    height: box.height + margin + topMargin,
  };
}

// Bounding box enclosing every box in `boxes`, padded outward for use as a
// newly placed parent's box (full descendant union, not just direct
// children). Throws on an empty array like unionBox does — callers guard
// with a length check and fall back to the viewport-center placement.
export function surroundingBox(
  boxes: Box[],
  margin: number,
  topMargin: number = margin,
): Box {
  return expandBox(unionBox(boxes), margin, topMargin);
}

/** The ends of a connection that runs in open space instead of between two
 * nodes. Each is marked with a pin. */
export interface PinnedEnds {
  a: Point;
  b: Point;
}

export interface VisibleConnection<T> {
  conn: T;
  a: { x: number; y: number };
  b: { x: number; y: number };
  /** Axis the route leaves `a` on. */
  orientation: ConnectionOrientation;
  /** Axis the route arrives at `b` on. Differs for single-knee routes. */
  endOrientation: ConnectionOrientation;
  knees: KneeCount;
}

/** A port dot in world coordinates, for edge anchoring. */
export interface PortAnchor {
  x: number;
  y: number;
  side: ConnectionSide;
}

// Computes the anchor point on a specific border side of `box`.
export function boxSidePoint(
  box: Box,
  side: ConnectionSide,
): { x: number; y: number } {
  switch (side) {
    case "top":
      return { x: box.x + box.width / 2, y: box.y };
    case "bottom":
      return { x: box.x + box.width / 2, y: box.y + box.height };
    case "left":
      return { x: box.x, y: box.y + box.height / 2 };
    case "right":
      return { x: box.x + box.width, y: box.y + box.height / 2 };
  }
}

// Computes boundary connection points and routing for visible connections
// between placed node boxes. Port-anchored ends (via `getPort`) pin the
// endpoint to the dot and route from its side; otherwise the edge leaves
// from the box boundary facing the other box's center. A connection on
// `pins` runs between them in the same way, as between two tiny boxes. The
// knee decision comes from `routeConnection`.
export function computeVisibleConnections<
  T extends {
    from: number;
    to: number;
    fromPort?: string | undefined;
    toPort?: string | undefined;
    pins?: PinnedEnds | undefined;
  },
>(
  connections: T[],
  getBox: (index: number) => Box | null | undefined,
  getPort?: (index: number, portLabel: string) => PortAnchor | undefined,
): VisibleConnection<T>[] {
  const pinBox = ({ x, y }: Point) => pinRect(x, y, PIN_SIZE);
  return connections.flatMap((conn) => {
    const { pins } = conn;
    const boxA = pins ? pinBox(pins.a) : getBox(conn.from);
    const boxB = pins ? pinBox(pins.b) : getBox(conn.to);
    if (!boxA || !boxB) return [];

    const portA =
      conn.fromPort !== undefined
        ? getPort?.(conn.from, conn.fromPort)
        : undefined;
    const portB =
      conn.toPort !== undefined ? getPort?.(conn.to, conn.toPort) : undefined;
    const sideA = portA?.side;
    const sideB = portB?.side;

    let a: { x: number; y: number };
    let b: { x: number; y: number };
    if (portA && portB) {
      a = { x: portA.x, y: portA.y };
      b = { x: portB.x, y: portB.y };
    } else if (portA) {
      a = { x: portA.x, y: portA.y };
      b = boxBoundaryPoint(boxB, a, orientationForSide(sideA ?? "right"));
    } else if (portB) {
      b = { x: portB.x, y: portB.y };
      a = boxBoundaryPoint(boxA, b, orientationForSide(sideB ?? "left"));
    } else {
      const centerA = boxCenter(boxA);
      const centerB = boxCenter(boxB);
      const orientation: ConnectionOrientation =
        Math.abs(centerB.x - centerA.x) >= Math.abs(centerB.y - centerA.y)
          ? "horizontal"
          : "vertical";
      a = boxBoundaryPoint(boxA, centerB, orientation);
      b = boxBoundaryPoint(boxB, centerA, orientation);
    }

    const routed = routeConnection(a, sideA, b, sideB, boxA, boxB);
    return [{ conn, a, b, ...routed }];
  });
}

// Whether `inner` lies fully inside `outer`. Used for marquee-select: a
// node is only selected once its entire bounding box is enclosed by the
// marquee rectangle, not merely overlapping it — the mental model users
// expect from most selection tools.
export function boxContains(outer: Box, inner: Box): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}

// Maps a text alignment + node size to the label <text>'s x/y/anchor/
// baseline. The two top-aligned variants are inset by TEXT_ALIGN_PADDING
// from the node's edges.
export function textPosition(
  align: TextAlign,
  width: number,
  height: number,
): { x: number; y: number; anchor: string; baseline: string } {
  switch (align) {
    case "top-center":
      return {
        x: width / 2,
        y: TEXT_ALIGN_PADDING,
        anchor: "middle",
        baseline: "hanging",
      };
    case "top-left":
      return {
        x: TEXT_ALIGN_PADDING,
        y: TEXT_ALIGN_PADDING,
        anchor: "start",
        baseline: "hanging",
      };
    case "center":
      return {
        x: width / 2,
        y: height / 2,
        anchor: "middle",
        baseline: "middle",
      };
  }
}

// Returns the centre point of a box.
export function boxCenter(box: Box): { x: number; y: number } {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

// Icon placement inside a node, in node-local coordinates. `size` is the
// rendered width *and* height (the glyph's own aspect ratio is preserved by
// the nested <svg>'s viewBox).
export interface NodeIconPlacement {
  x: number;
  y: number;
  size: number;
}

export interface NodeTextPlacement {
  x: number;
  y: number;
  anchor: string;
  baseline: string;
}

/** Where a node's icon and label go, in node-local coordinates. */
export interface NodeLabelLayout {
  /** `null` when the node has no icon. */
  icon: NodeIconPlacement | null;
  text: NodeTextPlacement;
}

// Insets/sizes of the icon+label block, in world units. The top-aligned
// variants sit in a row along the node's top edge; "center" stacks the icon
// above the label in the middle of the box.
const ICON_INSET = 8;
const ICON_SIZE_TOP = 14;
const ICON_SIZE_CENTER = 18;
const ICON_LABEL_GAP = 4;
const CENTER_ICON_LIFT = 20;
const CENTER_LABEL_DROP = 10;
// Rough average advance of one label glyph. Only used as a fallback when the
// rendered label width hasn't been measured yet (e.g. before first paint).
const LABEL_GLYPH_WIDTH = 7.5;

/**
 * Computes where a node's icon and label are drawn for a given text
 * alignment. Pure so the interactive canvas and the static/embed renderers
 * can't drift apart, and so the placement rules are unit-testable without a
 * DOM.
 *
 * `label` and `measuredLabelWidth` are only used for the "top-center"
 * alignment, which centers the icon *and* the label as one row. The rendered
 * label width is measured in the DOM by the caller; when it isn't available
 * yet, the row width falls back to a glyph-count estimate. Every other
 * placement depends only on the box size.
 */
export function nodeLabelLayout(
  align: TextAlign,
  label: string,
  width: number,
  height: number,
  hasIcon: boolean,
  measuredLabelWidth?: number,
  fontSize?: FontSize,
): NodeLabelLayout {
  if (!hasIcon) {
    return { icon: null, text: textPosition(align, width, height) };
  }
  const size = fontSize ?? DEFAULT_FONT_SIZE;
  const textScale = NODE_FONT_SCALE[size];
  const iconScale = NODE_ICON_SCALE[size];
  const iconTop = ICON_SIZE_TOP * iconScale;
  const iconCenter = ICON_SIZE_CENTER * iconScale;
  const gap = ICON_LABEL_GAP * iconScale;

  switch (align) {
    case "top-left":
      return {
        icon: { x: ICON_INSET, y: ICON_INSET, size: iconTop },
        text: {
          x: ICON_INSET + iconTop + gap,
          y: TEXT_ALIGN_PADDING,
          anchor: "start",
          baseline: "hanging",
        },
      };
    case "top-center": {
      const labelWidth =
        measuredLabelWidth !== undefined && measuredLabelWidth > 0
          ? measuredLabelWidth
          : label.length * LABEL_GLYPH_WIDTH * textScale;
      const estimatedWidth = Math.min(
        width - 2 * ICON_INSET,
        labelWidth + iconTop + gap,
      );
      const startX = Math.max(ICON_INSET, (width - estimatedWidth) / 2);
      return {
        icon: { x: startX, y: ICON_INSET, size: iconTop },
        text: {
          x: startX + iconTop + gap,
          y: TEXT_ALIGN_PADDING,
          anchor: "start",
          baseline: "hanging",
        },
      };
    }
    case "center":
      return {
        icon: {
          x: width / 2 - iconCenter / 2,
          y: height / 2 - CENTER_ICON_LIFT * iconScale,
          size: iconCenter,
        },
        text: {
          x: width / 2,
          y: height / 2 + CENTER_LABEL_DROP * textScale,
          anchor: "middle",
          baseline: "middle",
        },
      };
  }
}

// Node labels are always drawn with dominant-baseline "hanging": a layout's
// "middle" placement is converted with this font metric (where JetBrains
// Mono's middle baseline sits relative to its hanging one, in em). Drawing
// every label in one baseline is what lets a label slide between alignments
// by plain arithmetic: mixing baselines needs the font's real metrics, which
// browsers round per size and zoom, and any mismatch showed as a jump on a
// transition's first frame.
export const LABEL_MIDDLE_TO_HANGING_EM = -0.5252;

const ANCHOR_SHARE: Record<string, number> = { start: 0, middle: 0.5, end: 1 };

/** The `y` to draw `text` at with dominant-baseline "hanging". */
export function labelHangingY(text: NodeTextPlacement, fontPx: number): number {
  return text.baseline === "middle"
    ? text.y + LABEL_MIDDLE_TO_HANGING_EM * fontPx
    : text.y;
}

/** Left edge of a label `width` wide drawn at `text`. */
export function labelLeftX(text: NodeTextPlacement, width: number): number {
  return text.x - (ANCHOR_SHARE[text.anchor] ?? 0) * width;
}

function lerpNumber(from: number, to: number, t: number): number {
  return from + (to - from) * t;
}

/**
 * The icon of a node whose label layout changes in a diagram transition: it
 * slides and resizes from the leaving layout's icon to the target's, `t` of
 * the way. When only one layout has an icon, the target's is used as is. The
 * label itself is slid by DiagramNodeBody, which measures where the leaving
 * layout drew it (baselines cannot be placed exactly by arithmetic).
 */
export function blendNodeIcon(
  from: NodeLabelLayout,
  to: NodeLabelLayout,
  t: number,
): NodeIconPlacement | null {
  if (t >= 1 || !from.icon || !to.icon) return to.icon;
  return {
    x: lerpNumber(from.icon.x, to.icon.x, t),
    y: lerpNumber(from.icon.y, to.icon.y, t),
    size: lerpNumber(from.icon.size, to.icon.size, t),
  };
}

// Returns the midpoint of the side of `box` facing `towards`, for the
// given orientation: the box's left/right-centre if horizontal, or its
// top/bottom-centre if vertical. Both endpoints of a connection are always
// resolved with the *same* orientation (decided once from the two boxes'
// centres, by the caller) so the chosen side is consistent with the elbow
// shape connecting them.
export function boxBoundaryPoint(
  box: Box,
  towards: { x: number; y: number },
  orientation: ConnectionOrientation,
): { x: number; y: number } {
  const center = boxCenter(box);
  if (orientation === "horizontal") {
    const sign = towards.x >= center.x ? 1 : -1;
    return { x: center.x + sign * (box.width / 2), y: center.y };
  }
  const sign = towards.y >= center.y ? 1 : -1;
  return { x: center.x, y: center.y + sign * (box.height / 2) };
}

/**
 * SVG path of a line that turns at right angles in some of its `points`,
 * with those corners rounded by up to `radius`. Points on top of each other
 * or on the way to the next one leave no trace, so that a line can keep its
 * number of points while a transition moves them.
 */
export function roundedPath(points: readonly Point[], radius: number): string {
  const corners: Point[] = [];
  for (const point of points) {
    const last = corners.at(-1);
    const before = corners.at(-2);
    if (last?.x === point.x && last.y === point.y) continue;
    if (
      last &&
      before &&
      ((before.x === last.x && last.x === point.x) ||
        (before.y === last.y && last.y === point.y))
    ) {
      corners.pop();
    }
    corners.push(point);
  }
  const at = (x: number, y: number) => `${String(x)},${String(y)}`;
  return corners
    .flatMap((corner, i) => {
      const from = corners[i - 1];
      const to = corners[i + 1];
      if (!from) return [`M ${at(corner.x, corner.y)}`];
      if (!to) return [`L ${at(corner.x, corner.y)}`];
      const before = Math.hypot(corner.x - from.x, corner.y - from.y);
      const after = Math.hypot(to.x - corner.x, to.y - corner.y);
      // Two corners share the piece between them.
      const r = Math.min(
        radius,
        i === 1 ? before : before / 2,
        i === corners.length - 2 ? after : after / 2,
      );
      const inX = Math.sign(corner.x - from.x);
      const inY = Math.sign(corner.y - from.y);
      const outX = Math.sign(to.x - corner.x);
      const outY = Math.sign(to.y - corner.y);
      // Clockwise on screen, where y points down.
      const sweep = inX * outY - inY * outX > 0 ? 1 : 0;
      return [
        `L ${at(corner.x - inX * r, corner.y - inY * r)}`,
        `A ${at(r, r)} 0 0,${String(sweep)} ${at(corner.x + outX * r, corner.y + outY * r)}`,
      ];
    })
    .join(" ");
}

// Builds an SVG path with a straight/rounded-elbow route between two
// points that always leaves/enters along `orientation`'s axis —
// "horizontal" produces a horizontal-vertical-horizontal (H-V-H) jog,
// "vertical" produces a vertical-horizontal-vertical (V-H-V) jog. Falls
// back to a straight line when the two points are already aligned on the
// jog axis (no bend needed).
//
// When `endOrientation` differs from `orientation`, draws a single-knee
// L instead: leave along `orientation`, round one corner, arrive along
// `endOrientation`. Used when the two ends face different axes (e.g. a
// right-edge port to a top-edge port), where a double knee would add a
// pointless jog.
//
// Both variants share one abstract shape, built in terms of a "primary"
// axis p (the leave/enter direction) and "secondary" axis s (the jog
// direction); only the final p/s -> x/y mapping differs.
export function elbowPath(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  orientation: ConnectionOrientation,
  r = 10,
  endOrientation: ConnectionOrientation = orientation,
  // Where a double-knee route's middle segment crosses, as an absolute
  // coordinate on the leave axis (x for horizontal). Defaults to halfway;
  // see elbowKnee for shifting it clear of port tags.
  knee?: number,
): string {
  const horizontal = orientation === "horizontal";
  const toXY = (p: number, s: number): Point =>
    horizontal ? { x: p, y: s } : { x: s, y: p };
  const [ap, as_] = horizontal ? [ax, ay] : [ay, ax];
  const [bp, bs] = horizontal ? [bx, by] : [by, bx];
  const a = { x: ax, y: ay };
  const b = { x: bx, y: by };

  if (endOrientation !== orientation) {
    // Single knee: the corner sits at (bp, as_) in (p, s) space — i.e.
    // (bx, ay) for a horizontal leave, (ax, by) for a vertical one.
    return roundedPath(
      [a, toXY(bp, as_), b],
      Math.min(r, Math.abs(bp - ap) / 2, Math.abs(bs - as_) / 2),
    );
  }

  if (Math.abs(bs - as_) < 0.5) {
    return `M ${String(ax)},${String(ay)} L ${String(bx)},${String(by)}`;
  }

  const mp = knee ?? (ap + bp) / 2;
  // Both corners are equally round.
  const rc = Math.min(r, Math.abs(mp - ap), Math.abs(bp - mp));
  return roundedPath([a, toXY(mp, as_), toXY(mp, bs), b], rc);
}

/** Length of a connection's arrowhead along the wire, in world units. */
export const ARROW_LENGTH = 8;
const ARROW_HALF_WIDTH = 3;

/**
 * SVG `points` of the filled arrowhead at the `tip` of a wire coming from
 * `from`, whose last segment runs along `orientation`.
 */
export function arrowheadPoints(
  tip: { x: number; y: number },
  from: { x: number; y: number },
  orientation: ConnectionOrientation,
): string {
  const horizontal = orientation === "horizontal";
  const dirX = horizontal ? (tip.x >= from.x ? 1 : -1) : 0;
  const dirY = horizontal ? 0 : tip.y >= from.y ? 1 : -1;
  const backX = tip.x - dirX * ARROW_LENGTH;
  const backY = tip.y - dirY * ARROW_LENGTH;
  const sideX = -dirY * ARROW_HALF_WIDTH;
  const sideY = dirX * ARROW_HALF_WIDTH;
  return `${String(tip.x)},${String(tip.y)} ${String(backX + sideX)},${String(
    backY + sideY,
  )} ${String(backX - sideX)},${String(backY - sideY)}`;
}

/** A port's label tag at one end of a connection, drawn inward from the port. */
export interface PortTag {
  side: ConnectionSide;
  width: number;
}

// The stretch of `axis` that the tag of the port at `p` covers. Left/right
// tags hang inward from the port; top/bottom tags are centred on it.
function portTagSpan(
  p: { x: number; y: number },
  tag: PortTag,
  axis: "x" | "y",
): [number, number] {
  if (axis === "x") {
    switch (tag.side) {
      case "left":
        return [p.x, p.x + tag.width];
      case "right":
        return [p.x - tag.width, p.x];
      case "top":
      case "bottom":
        return [p.x - tag.width / 2, p.x + tag.width / 2];
    }
  }
  switch (tag.side) {
    case "top":
      return [p.y, p.y + TAG.height];
    case "bottom":
      return [p.y - TAG.height, p.y];
    case "left":
    case "right":
      return [p.y - TAG.height / 2, p.y + TAG.height / 2];
  }
}

type Span = [number, number];

// Midpoint of the segment `from`→`to` after trimming off the stretches that
// cover its ends (`spansFrom` at `from`, `spansTo` at `to`: port tags and
// arrowheads). Falls back to the plain midpoint when they leave no wire
// showing.
function visibleMid(
  from: number,
  to: number,
  spansFrom: Span[],
  spansTo: Span[],
): number {
  const dir = Math.sign(to - from);
  if (dir === 0) return from;
  let start = from;
  let end = to;
  for (const span of spansFrom) {
    start = dir > 0 ? Math.max(start, span[1]) : Math.min(start, span[0]);
  }
  for (const span of spansTo) {
    end = dir > 0 ? Math.min(end, span[0]) : Math.max(end, span[1]);
  }
  return (end - start) * dir > 0 ? (start + end) / 2 : (from + to) / 2;
}

/**
 * What covers the wire at each end of a connection, for label placement: the
 * port's label tag, and whether an arrowhead is drawn there.
 */
export interface LabelEnds {
  a?: PortTag | undefined;
  b?: PortTag | undefined;
  arrowA?: boolean | undefined;
  arrowB?: boolean | undefined;
}

// Everything at the end `p` that covers the wire running along `axis` towards
// `toward` (the coordinate of the other end of the segment).
function endSpans(
  p: { x: number; y: number },
  toward: number,
  axis: "x" | "y",
  tag: PortTag | undefined,
  arrow: boolean | undefined,
): Span[] {
  const spans: Span[] = [];
  if (tag) spans.push(portTagSpan(p, tag, axis));
  if (arrow) {
    spans.push(
      toward > p[axis]
        ? [p[axis], p[axis] + ARROW_LENGTH]
        : [p[axis] - ARROW_LENGTH, p[axis]],
    );
  }
  return spans;
}

const axisOf = (o: ConnectionOrientation): "x" | "y" =>
  o === "horizontal" ? "x" : "y";

// Where a straight route's label, or a double-knee route's middle segment,
// sits along the leave axis: halfway through the stretch of wire that the
// port tags at both ends leave uncovered (and, on a straight route only, the
// arrowheads: a double-knee route's middle segment crosses the wire at right
// angles, so its arrowheads on the end legs never touch it).
function sharedAxisMid(
  a: { x: number; y: number },
  b: { x: number; y: number },
  axis: "x" | "y",
  tags: LabelEnds,
  withArrows: boolean,
): number {
  return visibleMid(
    a[axis],
    b[axis],
    endSpans(a, b[axis], axis, tags.a, withArrows && tags.arrowA),
    endSpans(b, a[axis], axis, tags.b, withArrows && tags.arrowB),
  );
}

// Same threshold elbowPath uses to draw a route straight.
function isStraight(
  a: { x: number; y: number },
  b: { x: number; y: number },
  orientation: ConnectionOrientation,
): boolean {
  const cross = orientation === "horizontal" ? "y" : "x";
  return Math.abs(a[cross] - b[cross]) < 0.5;
}

/**
 * Where a double-knee route's middle segment should cross (pass to
 * `elbowPath` as `knee`), so it stays clear of the port tags at both ends:
 * a delegated port's tag hangs inward over the wire, and the plain midpoint
 * can land under it. `undefined` for straight and single-knee routes.
 */
export function elbowKnee(
  a: { x: number; y: number },
  b: { x: number; y: number },
  orientation: ConnectionOrientation,
  endOrientation: ConnectionOrientation,
  tags: LabelEnds = {},
): number | undefined {
  if (endOrientation !== orientation || isStraight(a, b, orientation)) {
    return undefined;
  }
  return sharedAxisMid(a, b, axisOf(orientation), tags, false);
}

// Centre of a connection label pill, which DiagramConnectionLabel centres on
// this point (box and text), so the pill sits on the wire. Double-knee routes
// put it on the middle segment (see elbowKnee). Single-knee L-shapes would
// float the endpoint midpoint in empty space, so anchor to the middle of the
// longer leg instead, keeping the pill on the wire. Straight routes and
// single-knee legs also skip the stretch covered by a port's own label tag
// (`tags`), which for a delegated port hangs inward over the wire, and the
// arrowheads, so the pill centres in the part of the wire still visible.
export function connectionLabelPoint(
  a: { x: number; y: number },
  b: { x: number; y: number },
  orientation: ConnectionOrientation,
  endOrientation: ConnectionOrientation,
  tags: LabelEnds = {},
): { x: number; y: number } {
  if (endOrientation !== orientation) {
    const corner =
      orientation === "horizontal" ? { x: b.x, y: a.y } : { x: a.x, y: b.y };
    const lenLeave =
      orientation === "horizontal"
        ? Math.abs(corner.x - a.x)
        : Math.abs(corner.y - a.y);
    const lenArrive =
      orientation === "horizontal"
        ? Math.abs(b.y - corner.y)
        : Math.abs(b.x - corner.x);
    if (lenLeave >= lenArrive) {
      const axis = axisOf(orientation);
      const v = visibleMid(
        a[axis],
        corner[axis],
        endSpans(a, corner[axis], axis, tags.a, tags.arrowA),
        [],
      );
      return axis === "x" ? { x: v, y: a.y } : { x: a.x, y: v };
    }
    const axis = axisOf(endOrientation);
    const v = visibleMid(
      corner[axis],
      b[axis],
      [],
      endSpans(b, corner[axis], axis, tags.b, tags.arrowB),
    );
    return axis === "x" ? { x: v, y: b.y } : { x: b.x, y: v };
  }
  const axis = axisOf(orientation);
  const straight = isStraight(a, b, orientation);
  const v = sharedAxisMid(a, b, axis, tags, straight);
  // Straight: on the wire at `v`. Double-knee: on the middle segment, which
  // crosses at `v` and is centred between the two ends across the axis.
  return axis === "x"
    ? { x: v, y: (a.y + b.y) / 2 }
    : { x: (a.x + b.x) / 2, y: v };
}

// Number of parent hops from the model root to `index`, following
// `parentOf` (typically `(i) => components[i]?.parent_component_index`).
// Takes a lookup function rather than the component array directly so this
// stays independent of the reactive `components` derived value.
export function depthOf(
  index: number,
  parentOf: (index: number) => number | undefined,
): number {
  let depth = 0;
  let current = parentOf(index);
  while (current !== undefined) {
    depth += 1;
    current = parentOf(current);
  }
  return depth;
}

// Orders placed component indices shallowest-first so parents are painted
// before their children.
export function computeRenderOrder(
  placedIndices: number[],
  parentOf: (index: number) => number | undefined,
): number[] {
  return [...placedIndices].sort(
    (a, b) => depthOf(a, parentOf) - depthOf(b, parentOf),
  );
}

// Determines which candidate container box (if any) the dragged node should be reparented into.
// Returns the candidate index with the highest depth that contains the dragged box's center,
// or null if none match.
export function findReparentTarget(
  draggedBox: Box,
  candidates: { index: number; box: Box; depth: number }[],
): number | null {
  const center = boxCenter(draggedBox);
  let bestIndex: number | null = null;
  let maxDepth = -1;

  for (const { index, box, depth } of candidates) {
    const containsCenter =
      center.x >= box.x &&
      center.x <= box.x + box.width &&
      center.y >= box.y &&
      center.y <= box.y + box.height;

    if (containsCenter && depth > maxDepth) {
      maxDepth = depth;
      bestIndex = index;
    }
  }

  return bestIndex;
}

export interface PortGeometry {
  label: string;
  role: "provider" | "consumer" | "peer";
  protocol?: string;
  x: number;
  y: number;
  side: ConnectionSide;
}

/** Where a port sits on the node outline: which side + 0..1 along that side.
 *
 * Prototype for the ports-visualisation brainstorm: per-view, free placement
 * (no role → side rule once dragged). `offset` 0 is the start of the side
 * (top/left), 1 is the end (bottom/right), clamped with a small inset so the
 * dot never sits exactly on a corner.
 */
export interface PortSpot {
  side: ConnectionSide;
  offset: number;
}

function orientationForSide(side: ConnectionSide): ConnectionOrientation {
  return side === "left" || side === "right" ? "horizontal" : "vertical";
}

/** Least distance of a port from a corner, as a share of the side it is on. */
export const PORT_CORNER_INSET = 0.08;

function clampOffset(value: number): number {
  if (Number.isNaN(value)) return 0.5;
  return Math.min(1 - PORT_CORNER_INSET, Math.max(PORT_CORNER_INSET, value));
}

// Converts a perimeter spot to node-local coordinates.
export function portSpotToXY(
  width: number,
  height: number,
  spot: PortSpot,
): { x: number; y: number } {
  const offset = clampOffset(spot.offset);
  switch (spot.side) {
    case "left":
      return { x: 0, y: offset * height };
    case "right":
      return { x: width, y: offset * height };
    case "top":
      return { x: offset * width, y: 0 };
    case "bottom":
      return { x: offset * width, y: height };
  }
}

// Projects a node-local point onto the nearest outline side. Used while
// dragging a port dot: the dot slides along the perimeter (perimeter-slider).
export function nearestPortSpot(
  width: number,
  height: number,
  x: number,
  y: number,
): PortSpot {
  const safeWidth = Math.max(1, width);
  const safeHeight = Math.max(1, height);
  const distLeft = Math.abs(x);
  const distRight = Math.abs(x - safeWidth);
  const distTop = Math.abs(y);
  const distBottom = Math.abs(y - safeHeight);
  const min = Math.min(distLeft, distRight, distTop, distBottom);
  if (min === distLeft)
    return { side: "left", offset: clampOffset(y / safeHeight) };
  if (min === distRight)
    return { side: "right", offset: clampOffset(y / safeHeight) };
  if (min === distTop)
    return { side: "top", offset: clampOffset(x / safeWidth) };
  return { side: "bottom", offset: clampOffset(x / safeWidth) };
}

// Snap-aware perimeter spot: picks the nearest side from the pointer, then
// snaps the *sliding* world coordinate to the grid and re-expresses it as an
// offset — so the dot stays glued to the outline while its along-edge
// position snaps like nodes do. The fixed axis stays exactly on the outline
// (it can't snap without moving the node itself).
export function snapPortSpot(
  width: number,
  height: number,
  boxX: number,
  boxY: number,
  pointerWorldX: number,
  pointerWorldY: number,
  snap: (value: number) => number,
): PortSpot {
  const side = nearestPortSpot(
    width,
    height,
    pointerWorldX - boxX,
    pointerWorldY - boxY,
  ).side;
  if (side === "left" || side === "right") {
    return {
      side,
      offset: clampOffset((snap(pointerWorldY) - boxY) / Math.max(1, height)),
    };
  }
  return {
    side,
    offset: clampOffset((snap(pointerWorldX) - boxX) / Math.max(1, width)),
  };
}

// Re-expresses placed port spots after a node resize so every dot keeps its
// world coordinate along its side: resizing a node no longer stretches a
// hand-made port layout. A dot on a side that moves rides along with it
// (its along-side coordinate is unchanged), dots on the other sides stay
// put. A dot the shrinking box passed ends up clamped at the corner inset.
// Always rebase from the spots captured at resize start (not the previous
// mousemove's), so shrinking past a dot and growing back within one gesture
// restores it and nothing drifts.
export function rebasePortSpots(
  startBox: Box,
  newBox: Box,
  startSpots: Readonly<Record<string, PortSpot>>,
): Record<string, PortSpot> {
  const out: Record<string, PortSpot> = {};
  for (const [label, spot] of Object.entries(startSpots)) {
    const startOffset = clampOffset(spot.offset);
    if (spot.side === "left" || spot.side === "right") {
      const worldY = startBox.y + startOffset * startBox.height;
      out[label] = {
        side: spot.side,
        offset: clampOffset((worldY - newBox.y) / Math.max(1, newBox.height)),
      };
    } else {
      const worldX = startBox.x + startOffset * startBox.width;
      out[label] = {
        side: spot.side,
        offset: clampOffset((worldX - newBox.x) / Math.max(1, newBox.width)),
      };
    }
  }
  return out;
}

// Computes relative (x, y) coordinates for ports around a node's border.
// Default (no spot override): consumers left, providers right, peers bottom.
// A port with `spot` is placed exactly there — free placement, any side — so
// a dragged port stays where the user dropped it (perimeter-slider prototype).
export function computePortPositions(
  width: number,
  height: number,
  ports: {
    label: string;
    role: "provider" | "consumer" | "peer";
    protocol?: string;
    spot?: PortSpot | undefined;
  }[],
): PortGeometry[] {
  const providers = ports.filter(
    (p) => p.role === "provider" && p.spot === undefined,
  );
  const consumers = ports.filter(
    (p) => p.role === "consumer" && p.spot === undefined,
  );
  const peers = ports.filter(
    (p) =>
      p.role !== "provider" && p.role !== "consumer" && p.spot === undefined,
  );

  const result: PortGeometry[] = [];

  // Dragged ports first: exact user placement wins over the role default.
  for (const p of ports) {
    if (p.spot === undefined) continue;
    const { x, y } = portSpotToXY(width, height, p.spot);
    result.push({ ...p, x, y, side: p.spot.side });
  }

  consumers.forEach((p, i) => {
    result.push({
      ...p,
      x: 0,
      y: ((i + 1) * height) / (consumers.length + 1),
      side: "left",
    });
  });

  providers.forEach((p, i) => {
    result.push({
      ...p,
      x: width,
      y: ((i + 1) * height) / (providers.length + 1),
      side: "right",
    });
  });

  peers.forEach((p, i) => {
    result.push({
      ...p,
      x: ((i + 1) * width) / (peers.length + 1),
      y: height,
      side: "bottom",
    });
  });

  return result;
}

export interface DirectionalHandle {
  side: ConnectionSide;
  x: number;
  y: number;
}

/** How many turning points a routed connection has: 0 (straight), 1 (L),
 * or 2 (double-knee jog). */
export type KneeCount = 0 | 1 | 2;

export interface RoutedConnection {
  /** Axis the route leaves `a` on. */
  orientation: ConnectionOrientation;
  /** Axis the route arrives at `b` on. Differs for single-knee routes. */
  endOrientation: ConnectionOrientation;
  knees: KneeCount;
}

// Whether point `p` lies strictly beyond `side` of `box` — i.e. in the
// outward half-plane, not touching the box. A single-knee corner must clear
// both boxes this way, otherwise a leg would travel inside a node.
function beyondSide(
  p: { x: number; y: number },
  side: ConnectionSide,
  box: Box,
): boolean {
  switch (side) {
    case "left":
      return p.x < box.x;
    case "right":
      return p.x > box.x + box.width;
    case "top":
      return p.y < box.y;
    case "bottom":
      return p.y > box.y + box.height;
  }
}

// Whether point `p` lies on the side a wire from `side` of `box` heads to.
// Usually that is beyond the side, outside the box. A proxy port on a system
// boundary that encloses the other end is the exception: its inner wire
// heads into the box, so the corner must sit strictly inside it instead.
function clearOfEnd(
  p: { x: number; y: number },
  side: ConnectionSide,
  box: Box,
  other: Box,
): boolean {
  if (!boxContains(box, other)) return beyondSide(p, side, box);
  return (
    p.x > box.x &&
    p.x < box.x + box.width &&
    p.y > box.y &&
    p.y < box.y + box.height
  );
}

// Decides how many knees a connection needs from its endpoints, the sides
// they leave from, and (optionally) the node boxes for a containment check.
// Same-axis ends keep the legacy behavior (straight when aligned, double
// knee otherwise). Different-axis ends get a single knee — but only when
// the corner clears both boxes (for an enclosing system's proxy port: lies
// inside it); otherwise the L would cut through a node
// and the legacy double knee degrades more gracefully. Unknown sides fall
// back to the legacy center-based rule.
export function routeConnection(
  a: { x: number; y: number },
  sideA: ConnectionSide | undefined,
  b: { x: number; y: number },
  sideB: ConnectionSide | undefined,
  boxA?: Box,
  boxB?: Box,
): RoutedConnection {
  const axisA = sideA === undefined ? undefined : orientationForSide(sideA);
  const axisB = sideB === undefined ? undefined : orientationForSide(sideB);
  if (
    axisA !== undefined &&
    axisB !== undefined &&
    sideA !== undefined &&
    sideB !== undefined
  ) {
    if (axisA !== axisB) {
      // Corner of the candidate L: (bx, ay) for a horizontal leave.
      const corner =
        axisA === "horizontal" ? { x: b.x, y: a.y } : { x: a.x, y: b.y };
      const clean =
        boxA === undefined ||
        boxB === undefined ||
        (clearOfEnd(corner, sideA, boxA, boxB) &&
          clearOfEnd(corner, sideB, boxB, boxA));
      if (clean) return { orientation: axisA, endOrientation: axisB, knees: 1 };
    }
    const aligned =
      axisA === "horizontal"
        ? Math.abs(b.y - a.y) < 0.5
        : Math.abs(b.x - a.x) < 0.5;
    return {
      orientation: axisA,
      endOrientation: axisA,
      knees: aligned ? 0 : 2,
    };
  }
  const known = axisA ?? axisB;
  if (known !== undefined) {
    const aligned =
      known === "horizontal"
        ? Math.abs(b.y - a.y) < 0.5
        : Math.abs(b.x - a.x) < 0.5;
    return {
      orientation: known,
      endOrientation: known,
      knees: aligned ? 0 : 2,
    };
  }
  const horizontal = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
  const orientation: ConnectionOrientation = horizontal
    ? "horizontal"
    : "vertical";
  const aligned = horizontal
    ? Math.abs(b.y - a.y) < 0.5
    : Math.abs(b.x - a.x) < 0.5;
  return { orientation, endOrientation: orientation, knees: aligned ? 0 : 2 };
}

// Computes 4 connection handle positions (top, right, bottom, left border midpoints)
export function computeDirectionalHandles(
  width: number,
  height: number,
): DirectionalHandle[] {
  return [
    { side: "top", x: width / 2, y: 0 },
    { side: "right", x: width, y: height / 2 },
    { side: "bottom", x: width / 2, y: height },
    { side: "left", x: 0, y: height / 2 },
  ];
}

/** One node resize hit-area: which handle it drives, its box, and its cursor. */
export interface ResizeHandleRect {
  handle: ResizeHandle;
  /** CSS cursor for this handle's drag direction. */
  cursor: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

// Computes the 8 transparent resize hit-areas around a node — 4 edge strips
// and 4 corner squares — in node-local coordinates (the caller renders them
// inside the node's own `translate(x, y)` group). Edge strips are inset by
// `cornerSize` so they never overlap the corners; every rect is at least 1
// unit long so a degenerate node still has something to grab.
export function computeResizeHandles(
  width: number,
  height: number,
  cornerSize: number,
  edgeThickness: number,
): ResizeHandleRect[] {
  const half = cornerSize / 2;
  const t = edgeThickness / 2;
  const edgeLengthX = Math.max(1, width - 2 * cornerSize);
  const edgeLengthY = Math.max(1, height - 2 * cornerSize);
  return [
    // Edges.
    {
      handle: "top",
      cursor: "ns-resize",
      x: cornerSize,
      y: -t,
      width: edgeLengthX,
      height: edgeThickness,
    },
    {
      handle: "bottom",
      cursor: "ns-resize",
      x: cornerSize,
      y: height - t,
      width: edgeLengthX,
      height: edgeThickness,
    },
    {
      handle: "left",
      cursor: "ew-resize",
      x: -t,
      y: cornerSize,
      width: edgeThickness,
      height: edgeLengthY,
    },
    {
      handle: "right",
      cursor: "ew-resize",
      x: width - t,
      y: cornerSize,
      width: edgeThickness,
      height: edgeLengthY,
    },
    // Corners.
    {
      handle: "top-left",
      cursor: "nwse-resize",
      x: -half,
      y: -half,
      width: cornerSize,
      height: cornerSize,
    },
    {
      handle: "top-right",
      cursor: "nesw-resize",
      x: width - half,
      y: -half,
      width: cornerSize,
      height: cornerSize,
    },
    {
      handle: "bottom-left",
      cursor: "nesw-resize",
      x: -half,
      y: height - half,
      width: cornerSize,
      height: cornerSize,
    },
    {
      handle: "bottom-right",
      cursor: "nwse-resize",
      x: width - half,
      y: height - half,
      width: cornerSize,
      height: cornerSize,
    },
  ];
}

export interface ConnectTargetCandidate {
  index: number;
  box: Box;
  depth: number;
  ports: { label: string; x: number; y: number }[];
}

// Determines the target component and optional port under the cursor when dropping a connection.
// Prioritizes specific port handles first, followed by the deepest (topmost nested) component box.
export function findConnectTarget(
  point: { x: number; y: number },
  sourceIndex: number,
  candidates: ConnectTargetCandidate[],
  portSnapRadius = 15,
): { compIndex: number; portLabel: string | null } | null {
  // Pass 1: Check if cursor is directly over a specific port
  let bestPortHit: {
    compIndex: number;
    portLabel: string;
    distance: number;
    depth: number;
  } | null = null;

  for (const candidate of candidates) {
    if (candidate.index === sourceIndex) continue;
    for (const port of candidate.ports) {
      const worldX = candidate.box.x + port.x;
      const worldY = candidate.box.y + port.y;
      const dist = Math.hypot(point.x - worldX, point.y - worldY);
      if (dist <= portSnapRadius) {
        if (
          !bestPortHit ||
          dist < bestPortHit.distance ||
          candidate.depth > bestPortHit.depth
        ) {
          bestPortHit = {
            compIndex: candidate.index,
            portLabel: port.label,
            distance: dist,
            depth: candidate.depth,
          };
        }
      }
    }
  }

  if (bestPortHit) {
    return {
      compIndex: bestPortHit.compIndex,
      portLabel: bestPortHit.portLabel,
    };
  }

  // Pass 2: Check which component box contains the point, picking the deepest (topmost) component
  let bestBoxHit: { compIndex: number; depth: number } | null = null;

  for (const candidate of candidates) {
    if (candidate.index === sourceIndex) continue;
    const { box, depth, index } = candidate;
    if (
      point.x >= box.x &&
      point.x <= box.x + box.width &&
      point.y >= box.y &&
      point.y <= box.y + box.height
    ) {
      if (!bestBoxHit || depth > bestBoxHit.depth) {
        bestBoxHit = { compIndex: index, depth };
      }
    }
  }

  if (bestBoxHit) {
    return { compIndex: bestBoxHit.compIndex, portLabel: null };
  }

  return null;
}

export interface LcaScope {
  lcaScopePath: string;
  /** The source component's path relative to the scope; empty for the scope itself. */
  fromComponent: string;
  /** The target component's path relative to the scope; empty for the scope itself. */
  toComponent: string;
}

// Computes the Lowest Common Ancestor (LCA) scope of two components and each
// component's path relative to it. `null` for components of different systems.
export function computeLcaScope(
  srcKey: string,
  targetKey: string,
): LcaScope | null {
  const srcParts = srcKey.split("/").filter(Boolean);
  const targetParts = targetKey.split("/").filter(Boolean);

  if (srcParts.length === 0 || targetParts.length === 0) return null;
  if (srcParts[0] !== targetParts[0]) {
    // Cross-system connections are not supported
    return null;
  }

  // Find longest common prefix length
  let prefixLen = 0;
  while (
    prefixLen < srcParts.length &&
    prefixLen < targetParts.length &&
    srcParts[prefixLen] === targetParts[prefixLen]
  ) {
    prefixLen++;
  }

  return {
    lcaScopePath: srcParts.slice(0, prefixLen).join("/"),
    fromComponent: srcParts.slice(prefixLen).join("/"),
    toComponent: targetParts.slice(prefixLen).join("/"),
  };
}
