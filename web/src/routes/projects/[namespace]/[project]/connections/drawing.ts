// Geometry of the drawn breakdown: how large and how far apart its component
// boxes and hops are, where the connectors run, and which ports the boxes
// name. Lengths are the diagram's world units, on the same 10-unit grid as
// Modeling: a box keeps its edges on grid lines, and one zoom maps the whole
// drawing to pixels.
import { keyWithinRoot } from "../../../../../modelKeys";
import {
  ARROW_LENGTH,
  elbowPath,
  STATUS_ICON,
  type Box,
  type ConnectionSide,
} from "../modeling/geometry";
import { GRID_BASE_SPACING } from "../modeling/grid";
import { warning, type Occurrence } from "./breakdown";
import { clearRun, type layout } from "./routeLayout";

type Drawing = ReturnType<typeof layout>;
type Placed = Drawing["nodes"][number];

/** Zooms to choose from, closest first. Each one keeps the grid on whole
 * pixels, and the furthest still shows a connection's name at 11px. */
const ZOOMS = [1.5, 1.4, 1.3, 1.2] as const;

/** Side of a component box, as in Modeling, and its height in a low area. */
const BOX = 100;
const LOW_BOX = 70;
/** Least space between two boxes. */
const BOX_GAP = 20;
/** Distance between columns: the least, a comfortable one and the most. */
const PITCH = { least: 110, comfortable: 130, most: 200 };
/** Distances between rows, with full or low boxes above them, the most
 * spacious first. The drawing zooms in once there is room for the second. */
const ROWS = [
  { pitch: 70, low: false },
  { pitch: 60, low: false },
  { pitch: 50, low: false },
  { pitch: 50, low: true },
  { pitch: 40, low: true },
] as const;
/** From the boxes to the first row, which puts the rows between grid lines,
 * and from the last row to the lower edge of its notes. */
const LEAD = 45;
const FOOT = 19;
export const MARGIN = 10;

/** Side of the pin at each end of a hop. */
export const PIN = 7;
/** Wire left between a name and the middle of a pin: the arrowhead and a
 * dash. */
const WIRE_END = 20;
/** Text size, padding and height of a name tag, on a wire
 * (DiagramConnectionLabel) and on a component box (DiagramPortLabel). */
export const TAG = { font: 9, padding: 4, height: 13 };
/** The line under a name: where it starts, its height, its icons with the
 * space after them, and how far it stays from the middle of a hop whose
 * connectors leave there, and from the hop's ends. */
const NOTE = {
  top: 8.5,
  height: 10,
  icon: 10,
  gap: 3,
  aside: 5,
  end: 6,
};
/** Space above a hop's name for the tip of its connector. */
const TIP = 3;

export interface Frame {
  /** Screen pixels per world unit. */
  zoom: number;
  /** Distance between columns and between rows. */
  pitch: number;
  rowPitch: number;
  /** Size of a component box. */
  box: { width: number; height: number };
  /** The whole drawing with its margins. */
  width: number;
  height: number;
}

/** Column and row centres, from the top left corner of the first box. */
export function columnX(frame: Frame, column: number): number {
  return frame.box.width / 2 + column * frame.pitch;
}
export function rowY(frame: Frame, row: number): number {
  return frame.box.height + LEAD + row * frame.rowPitch;
}

const snapUp = (length: number) =>
  Math.ceil(length / GRID_BASE_SPACING) * GRID_BASE_SPACING;

/**
 * Spacing for a drawing shown in `area` (pixels). A large area zooms in and
 * spreads the drawing out, a small one tightens it. Once that is not enough
 * the drawing outgrows the area, which then scrolls: names keep their size
 * and their place between the ends of their connection.
 */
export function fitFrame(
  area: { width: number; height: number },
  content: ReturnType<typeof measure>,
): Frame {
  const named = Math.min(snapUp(content.name), PITCH.most - BOX_GAP);
  const least = Math.min(
    PITCH.most,
    Math.max(PITCH.least, snapUp(content.pitch), named + BOX_GAP),
  );
  const side = (pitch: number) => Math.min(BOX, pitch - BOX_GAP);
  const widthAt = (pitch: number) =>
    (content.columns - 1) * pitch + Math.max(named, side(pitch)) + 2 * MARGIN;
  const heightAt = (box: number, rowPitch: number) =>
    box + LEAD + (content.rows - 1) * rowPitch + FOOT + 2 * MARGIN;

  const zoom =
    ZOOMS.find(
      (z) =>
        widthAt(Math.max(least, PITCH.comfortable)) * z <= area.width &&
        heightAt(BOX, ROWS[1].pitch) * z <= area.height,
    ) ?? ZOOMS[3];
  let pitch = PITCH.most;
  while (pitch > least && widthAt(pitch) * zoom > area.width)
    pitch -= GRID_BASE_SPACING;
  const boxHeight = (low: boolean) => (low ? LOW_BOX : side(pitch));
  const rows =
    ROWS.find(
      (r) => heightAt(boxHeight(r.low), r.pitch) * zoom <= area.height,
    ) ?? ROWS[4];
  const height = boxHeight(rows.low);
  return {
    zoom,
    pitch,
    rowPitch: rows.pitch,
    box: { width: Math.max(named, side(pitch)), height },
    width: widthAt(pitch),
    height: heightAt(height, rows.pitch),
  };
}

/** Advance of JetBrains Mono, which every name on a diagram is set in. */
const GLYPH_EM = 0.6;
/** Average width of a letter of the interface font at the size of a tag. */
const FLAG_GLYPH = 5;

function monoWidth(text: string, fontPx: number): number {
  return text.length * fontPx * GLYPH_EM;
}

/** `text` as it fits into `room`, keeping its start or its end. */
export function shorten(
  text: string,
  room: number,
  fontPx: number,
  keep: "start" | "end" = "start",
): string {
  const glyphs = Math.max(1, Math.floor(room / (fontPx * GLYPH_EM) + 1e-6));
  if (text.length <= glyphs) return text;
  return keep === "start"
    ? text.slice(0, glyphs - 1) + "…"
    : "…" + text.slice(text.length - glyphs + 1);
}

function tagWidth(label: string): number {
  return monoWidth(label, TAG.font) + 2 * TAG.padding;
}

/** Whether the hops that realize a hop are drawn below it. */
function expanded(node: Occurrence, limit: number): boolean {
  return node.depth < limit && node.children.length > 0;
}

/** Width of a hop's name without its text: the padding and a status icon. */
function nameFrame(node: Occurrence): number {
  return (
    2 * TAG.padding +
    (node.entry.complete ? 0 : STATUS_ICON.size + STATUS_ICON.gap)
  );
}

/** Estimated width of the line under a name, see RealizationDiagram. */
function noteWidth(node: Occurrence, limit: number): number {
  const { complete, protocol, realized_by } = node.entry;
  const brief = expanded(node, limit);
  const flags = warning(node);
  const icon = NOTE.icon + NOTE.gap;
  const width =
    (complete && (!brief || realized_by.length === 0) ? icon : 0) +
    (brief ? 0 : monoWidth(protocol ?? "No protocol", TAG.font) + NOTE.gap) +
    (node.copies.length > 1 ? icon : 0) +
    (flags ? icon + flags.length * FLAG_GLYPH + NOTE.gap : 0);
  return Math.max(0, width - NOTE.gap);
}

/** The port at one end of a hop, seen from the place its column shows: a
 * nested port has its path in front, as on a Modeling view that hides the
 * component it belongs to. */
function portName(column: string, component: string, port: string) {
  if (component === column) return port;
  const path = component.startsWith(column + "/")
    ? component.slice(column.length + 1)
    : keyWithinRoot(component);
  return `${path}/${port}`;
}

/** The ports of a hop, each with its column and the side its wire leaves to. */
function ends({ entry, from, to }: Placed, columns: readonly string[]) {
  return (
    [
      [from, to, entry.from, entry.from_port],
      [to, from, entry.to, entry.to_port],
    ] as const
  ).flatMap(([at, other, component, port]) =>
    port
      ? [
          {
            at,
            side: other < at ? ("left" as const) : ("right" as const),
            label: portName(columns[at] ?? "", component, port),
          },
        ]
      : [],
  );
}

/** Size of the component names (DiagramNodeBody), and the space beside them. */
const NAME = { font: 13, side: 2 };

export function componentLabel(key: string, frame: Frame): string {
  return shorten(
    keyWithinRoot(key),
    frame.box.width - 2 * NAME.side,
    NAME.font,
  );
}

/** What a drawing needs of its frame for every name to fit. */
export function measure({ nodes, columns, rows }: Drawing, limit: number) {
  return {
    columns: columns.length,
    rows,
    /** Distance between columns for the names of the hops. */
    pitch: Math.max(
      ...nodes.map(({ node, entry, from, to }) => {
        const name = nameFrame(node) + monoWidth(entry.ref.label, TAG.font);
        const note = noteWidth(node, limit);
        return (
          Math.max(
            name + 2 * WIRE_END,
            expanded(node, limit)
              ? note && 2 * (NOTE.aside + note + NOTE.end)
              : note + 2 * NOTE.end,
          ) / Math.abs(to - from)
        );
      }),
    ),
    /** Width of a box for the names of the components and their ports. */
    name: Math.max(
      ...columns.map(
        (key) => monoWidth(keyWithinRoot(key), NAME.font) + 2 * NAME.side,
      ),
      ...nodes.flatMap((n) => ends(n, columns).map((p) => tagWidth(p.label))),
    ),
  };
}

/** A hop as it is drawn. */
export interface Span {
  node: Occurrence;
  /** Where it leaves and arrives, the middle between them, and its row. */
  a: number;
  b: number;
  cx: number;
  y: number;
  /** Its name, shortened to the space between its ends. */
  label: string;
  /** Widths of the box around the name and of the line below it. */
  name: number;
  note: number;
  /** The line keeps to the right of the connectors that leave the name. */
  aside: boolean;
}

export function spansOf(drawing: Drawing, frame: Frame, limit: number): Span[] {
  return drawing.nodes.map(({ node, entry, from, to, row }) => {
    const a = columnX(frame, from);
    const b = columnX(frame, to);
    const length = Math.abs(b - a);
    const aside = expanded(node, limit);
    const label = shorten(
      entry.ref.label,
      length - 2 * WIRE_END - nameFrame(node),
      TAG.font,
    );
    return {
      node,
      a,
      b,
      cx: (a + b) / 2,
      y: rowY(frame, row),
      label,
      name: nameFrame(node) + monoWidth(label, TAG.font),
      note: Math.min(
        noteWidth(node, limit),
        aside ? length / 2 - NOTE.aside - NOTE.end : length - 2 * NOTE.end,
      ),
      aside,
    };
  });
}

/** The space each part of a hop takes up, apart from its wire. */
export function occupied({ a, b, cx, y, name, note, aside }: Span) {
  const box = (x: number, top: number, width: number, height: number): Box => ({
    x,
    y: top,
    width,
    height,
  });
  const tip = b - (Math.sign(b - a) * PIN) / 2;
  return {
    name: box(cx - name / 2, y - TAG.height / 2, name, TAG.height),
    note: note
      ? box(
          aside ? cx + NOTE.aside : cx - note / 2,
          y + NOTE.top,
          note,
          NOTE.height,
        )
      : null,
    pins: [a, b].map((x) => box(x - PIN / 2, y - PIN / 2, PIN, PIN)),
    head: box(b > a ? tip - ARROW_LENGTH : tip, y - 3, ARROW_LENGTH, 6),
  };
}

/** Where a connector points at the hop it leads to. */
export function connectorTip(span: Span) {
  return { x: span.cx, y: span.y - TAG.height / 2 - TIP };
}

/**
 * The path of a connector from a hop down to one that realizes it. When
 * parallel hops occupy several rows, a straight line down the middle would
 * make one sibling look like a child of another. It then runs beside the
 * names in between.
 */
export function connector(
  frame: Frame,
  spans: readonly Span[],
  parent: Span,
  span: Span,
): string {
  const half = frame.rowPitch / 2;
  const top = parent.y + half;
  const bottom = span.y - half;
  const start = parent.y + TAG.height / 2;
  const tip = connectorTip(span);
  // Leave a straight piece above the tip.
  const radius = Math.min(10, half - 14);
  const bend = (x1: number, y1: number, x2: number, y2: number, at: number) =>
    elbowPath(x1, y1, x2, y2, "vertical", radius, "vertical", at);
  if (top === bottom) return bend(parent.cx, start, tip.x, tip.y, top);
  const run = clearRun(
    spans
      .filter((s) => s.y > top && s.y < bottom)
      .flatMap((s) => {
        const { name, note, pins, head } = occupied(s);
        return [name, ...(note ? [note] : []), ...pins, head].map((part) => ({
          cx: part.x + part.width / 2,
          width: part.width,
        }));
      }),
    span.cx,
    parent.cx,
    // A hop further down gets its own run, straight above it.
    spans.filter((s) => s.y > span.y).map((s) => s.cx),
    [6, 3],
  );
  const middle = (top + bottom) / 2;
  return (
    bend(parent.cx, start, run, middle, top) +
    bend(run, middle, tip.x, tip.y, bottom)
  );
}

/** The hops in the order to draw them: later ones cover the pins they share.
 * The selected one comes last, after the other visits to its connection. */
export function paintOrder<T extends { node: Occurrence }>(
  hops: readonly T[],
  selected: Occurrence,
): T[] {
  function rank({ node }: T) {
    if (node === selected) return 3;
    if (node.entry === selected.entry) return 2;
    return !node.entry.complete || warning(node) ? 1 : 0;
  }
  return [...hops].sort((a, b) => rank(a) - rank(b));
}

/** A port named on a component box, placed from the box's top left corner. */
interface PortTag {
  label: string;
  side: ConnectionSide;
  x: number;
  y: number;
}

/**
 * The ports to name on each column's box. The selected hop's ends show its
 * own ports, and the other boxes those used in the same layer, one for the
 * hops to each side. A single port sits at the bottom, where the guide to its
 * hop starts. Two are on the sides their hops leave to, like ports in
 * Modeling.
 */
export function portTags(
  { nodes, columns }: Pick<Drawing, "nodes" | "columns">,
  selected: Occurrence,
  box: Frame["box"],
): PortTag[][] {
  const layer = nodes
    .filter((p) => p.node.depth === selected.depth)
    .flatMap((p) =>
      ends(p, columns).map(({ at, side, label }) => ({
        at,
        side,
        label: shorten(label, box.width - 2 * TAG.padding, TAG.font, "end"),
        own: p.node === selected,
      })),
    );
  return columns.map((_, column) => {
    const all = layer.filter((e) => e.at === column);
    const own = all.filter((e) => e.own);
    const used = own.length ? own : all;
    const left = used.find((e) => e.side === "left");
    const right = used.find((e) => e.side === "right");
    const first = left ?? right;
    if (!first) return [];
    const beside =
      tagWidth(left?.label ?? "") + tagWidth(right?.label ?? "") <
      box.width - TAG.padding;
    if (
      !left ||
      !right ||
      left.label === right.label ||
      // A low box has no second line for them under its name.
      (!beside && box.height <= LOW_BOX)
    )
      return [
        {
          label: first.label,
          side: "bottom",
          x: box.width / 2,
          y: box.height,
        },
      ];
    const y = box.height - TAG.height / 2;
    return [
      {
        label: left.label,
        side: "left",
        x: 0,
        y: beside ? y : y - TAG.height - 1,
      },
      { label: right.label, side: "right", x: box.width, y },
    ];
  });
}
