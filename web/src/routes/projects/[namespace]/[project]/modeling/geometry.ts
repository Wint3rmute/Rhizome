// Pure geometry helpers for the diagrams canvas (web/src/routes/views/
// ModelingPage.svelte). Deliberately has zero Svelte/DOM dependency, so it can be
// unit tested directly (see geometry.test.ts) without mounting a component.
// They are for editing: where things in a scene are drawn comes from Rust (see
// `drawingOf`).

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

export type ConnectionSide = "top" | "bottom" | "left" | "right";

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

// Clamps `child`'s position (and, if it doesn't fit, its size) so it stays
// fully inside `parent`, inset by `margin` on all sides (or by `topMargin`
// specifically on top, if given — e.g. to reserve room for the parent's
// own title text, which is rendered near the top of its box). Used wherever
// the child's top-left corner is free to move (drag, initial placement,
// cascading after the parent moves).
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

// Returns the centre point of a box.
export function boxCenter(box: Box): { x: number; y: number } {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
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

/** Least distance of a port from a corner, as a share of the side it is on. */
const PORT_CORNER_INSET = 0.08;

function clampOffset(value: number): number {
  if (Number.isNaN(value)) return 0.5;
  return Math.min(1 - PORT_CORNER_INSET, Math.max(PORT_CORNER_INSET, value));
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

/** One end of a dragged connection: where its port is, on which box. */
export interface DraggedEnd {
  box: Box;
  side: ConnectionSide;
  at: { x: number; y: number };
  /** Other connections use the port too, so it stays where it is. */
  fixed: boolean;
}

// Where the ports of a connection go while its line is dragged from `start` to
// `pointer`: level with each other where their sides allow it, so that the line
// is straight. `null` is a port that stays.
export function dragConnection(
  a: DraggedEnd,
  b: DraggedEnd,
  start: { x: number; y: number },
  pointer: { x: number; y: number },
  snap: (value: number) => number,
): [PortSpot | null, PortSpot | null] {
  const fixed = a.fixed !== b.fixed ? (a.fixed ? a : b) : null;
  const axis = slideAxis(a.side);
  let to: (end: DraggedEnd) => number;

  if (axis !== slideAxis(b.side)) {
    // Around one corner: each port follows the pointer along its own side.
    to = (end) => snap(pointer[slideAxis(end.side)]);
  } else if (
    a.side === b.side &&
    !boxContains(a.box, b.box) &&
    !boxContains(b.box, a.box)
  ) {
    // A level line would cut through a box: both move by the same distance.
    let delta = snap(a.at[axis] + pointer[axis] - start[axis]) - a.at[axis];
    for (const end of [a, b].filter((end) => end !== fixed)) {
      const [low, high] = slideRange(end);
      delta = clamp(delta, low - end.at[axis], high - end.at[axis]);
    }
    to = (end) => end.at[axis] + delta;
  } else {
    const [lowA, highA] = slideRange(a);
    const [lowB, highB] = slideRange(b);
    const low = Math.max(lowA, lowB);
    const high = Math.min(highA, highB);
    const level = fixed ? fixed.at[axis] : snap(pointer[axis]);
    // Without any overlap, each port goes as near to the other as it can.
    to =
      low <= high
        ? () => clamp(level, low, high)
        : (end) => (fixed ? level : end === a ? lowB : lowA);
  }

  const spot = (end: DraggedEnd): PortSpot | null => {
    if (end === fixed) return null;
    const [origin, length] = sideSpan(end);
    const [low, high] = slideRange(end);
    return {
      side: end.side,
      offset: clampOffset((clamp(to(end), low, high) - origin) / length),
    };
  };
  return [spot(a), spot(b)];
}

function slideAxis(side: ConnectionSide): "x" | "y" {
  return side === "left" || side === "right" ? "y" : "x";
}

/** Where the side of a port starts and how long it is, along that side. */
function sideSpan({ box, side }: DraggedEnd): [number, number] {
  return slideAxis(side) === "y"
    ? [box.y, Math.max(1, box.height)]
    : [box.x, Math.max(1, box.width)];
}

/** How far a port can slide along its side. */
function slideRange(end: DraggedEnd): [number, number] {
  const [origin, length] = sideSpan(end);
  return [
    origin + PORT_CORNER_INSET * length,
    origin + (1 - PORT_CORNER_INSET) * length,
  ];
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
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

export interface DirectionalHandle {
  side: ConnectionSide;
  x: number;
  y: number;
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
  ports: ({ label: string } & Point)[];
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
      const dist = Math.hypot(point.x - port.x, point.y - port.y);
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
