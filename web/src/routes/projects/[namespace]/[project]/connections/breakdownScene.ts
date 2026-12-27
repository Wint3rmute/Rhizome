// A connection's breakdown as a diagram scene: the places of its route as
// component boxes, its hops as connections in rows below them, and the lines
// that lead from each hop to the ones that realize it. The canvas of every
// other diagram draws it, and glides from one breakdown to the next.
//
// What is left to do here is to lay it out, so that every name fits. Lengths
// are the diagram's world units, on the same 10-unit grid as Modeling: a box
// keeps its edges on grid lines, and one zoom maps the drawing to pixels.
//
// Every breakdown has the middle of its line of boxes at the same point of the
// diagram, and shows that at the same point of the page. A transition zooms
// around what stays where it is, and that is then the middle, not a corner.
import { keyWithinRoot } from "../../../../../modelKeys";
import { connectionRefKey } from "../../../../../modelView";
import type { Camera } from "../modeling/blend";
import {
  ARROW_LENGTH,
  NODE_FONT_BASE_PX,
  PORT_CORNER_INSET,
  type Box,
  type PinnedEnds,
  type Point,
} from "../modeling/geometry";
import { GRID_BASE_SPACING } from "../modeling/grid";
import { PIN_SIZE } from "../modeling/primitives/stroke";
import type {
  DiagramEdge,
  DiagramLine,
  DiagramNode,
  DiagramPort,
  DiagramScene,
} from "../modeling/scene";
import {
  CAPTION,
  captionWidth,
  monoWidth,
  shorten,
  TAG,
  TAG_ICON,
  tagWidth,
  type CaptionPart,
} from "../modeling/tag";
import {
  ancestry,
  blocker,
  pathOf,
  warning,
  type Breakdown,
  type Occurrence,
} from "./breakdown";
import { clearRun, type layout } from "./routeLayout";

type Drawing = ReturnType<typeof layout>;
type Placed = Drawing["nodes"][number];

/** Zooms to choose from, closest first. Each one keeps the grid on whole
 * pixels, and the furthest still shows a connection's name at 11px. */
const ZOOMS = [1.5, 1.4, 1.3, 1.2] as const;

/** Where the middle of the line of boxes is in the diagram, on both axes. That
 * is the middle of a coarse cell of the grid, which keeps most guides and pins
 * off its bold lines. */
const MIDDLE = 50;
/** How far that is below the upper edge of the area, in pixels. There is room
 * for half a box at the closest zoom. It is the same for every drawing, so it
 * must not depend on how much there is to draw. */
const TOP = 94;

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
/** From the boxes to the first row. There is no caption in between, so it can
 * be closer than the next row. This also puts the rows between grid lines. */
const lead = (rowPitch: number) => rowPitch - 15;
/** From the last row past its captions, and the space beside the boxes. */
const FOOT = 24;
const MARGIN = 10;

/** Wire left between a name and the middle of a pin: the arrowhead and a
 * dash. */
const WIRE_END = 20;
/** Space between a caption and the ends of its hop. */
const CAPTION_END = 6;
/** Space above a hop's name for the tip of the line that leads to it. */
const TIP = 3;
/** How far a guide goes on below the last hop at its column. */
const GUIDE_END = 10;
/** Space on both sides of a component's name in its box. */
const NAME_SIDE = 2;

export interface Frame {
  /** Screen pixels per world unit. */
  zoom: number;
  /** Distance between columns and between rows. */
  pitch: number;
  rowPitch: number;
  /** Size of a component box. */
  box: { width: number; height: number };
  /** The line that the boxes form. */
  line: Box;
  /** The whole drawing with its margins, in pixels. */
  width: number;
  height: number;
}

/** Column and row centres. */
function columnX({ line, box, pitch }: Frame, column: number): number {
  return line.x + box.width / 2 + column * pitch;
}
function rowY({ line, rowPitch }: Frame, row: number): number {
  return line.y + line.height + lead(rowPitch) + row * rowPitch;
}

const snapUp = (length: number) =>
  Math.ceil(length / GRID_BASE_SPACING) * GRID_BASE_SPACING;

/** Where a length starts that has its middle at MIDDLE, or half a grid step
 * beyond if that is what puts both of its ends on grid lines. */
const centred = (length: number) =>
  MIDDLE - Math.floor(length / 2 / GRID_BASE_SPACING) * GRID_BASE_SPACING;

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
  const lineAt = (pitch: number) =>
    (content.columns - 1) * pitch + Math.max(named, side(pitch));
  const widthAt = (pitch: number, zoom: number) =>
    Math.ceil((lineAt(pitch) + 2 * MARGIN) * zoom);
  const heightAt = (box: number, pitch: number, zoom: number) => {
    const rows = lead(pitch) + (content.rows - 1) * pitch + FOOT;
    return TOP + Math.ceil((box / 2 + rows) * zoom);
  };

  const zoom =
    ZOOMS.find(
      (z) =>
        widthAt(Math.max(least, PITCH.comfortable), z) <= area.width &&
        heightAt(BOX, ROWS[1].pitch, z) <= area.height,
    ) ?? ZOOMS[3];
  let pitch = PITCH.most;
  while (pitch > least && widthAt(pitch, zoom) > area.width)
    pitch -= GRID_BASE_SPACING;
  const boxHeight = (low: boolean) => (low ? LOW_BOX : side(pitch));
  const rows =
    ROWS.find(
      (r) => heightAt(boxHeight(r.low), r.pitch, zoom) <= area.height,
    ) ?? ROWS[4];
  const height = boxHeight(rows.low);
  const width = lineAt(pitch);
  return {
    zoom,
    pitch,
    rowPitch: rows.pitch,
    box: { width: Math.max(named, side(pitch)), height },
    line: { x: centred(width), y: centred(height), width, height },
    width: widthAt(pitch, zoom),
    height: heightAt(height, rows.pitch, zoom),
  };
}

/**
 * The paper a drawing is on, in pixels, and the camera that shows the middle of
 * its boxes halfway across, at the height that all of them have. The paper is
 * as large as `area`, or as the drawing if that is larger. The camera's half
 * pixel puts strokes on whole pixels instead of across two.
 */
export function onPaper(
  frame: Frame,
  area: { width: number; height: number },
): { width: number; height: number; camera: Camera } {
  const { zoom, line } = frame;
  const width = Math.max(area.width, frame.width);
  const height = Math.max(area.height, frame.height);
  const start = (at: number, middle: number) =>
    -(Math.round(at - middle * zoom) + 0.5) / zoom;
  return {
    width,
    height,
    camera: {
      x: start(width / 2, line.x + line.width / 2),
      y: start(TOP, line.y + line.height / 2),
      zoom,
    },
  };
}

/** Whether the hops that realize a hop are drawn below it. */
function expanded(node: Occurrence, limit: number): boolean {
  return node.depth < limit && node.children.length > 0;
}

/** What a hop's caption says, with the words for an icon that stands alone. */
interface Trait extends CaptionPart {
  spoken?: string;
}

/**
 * What there is to know about a hop besides its name: that it is a leaf or
 * can be expanded, its protocol, and that the route uses it more than once.
 * `brief` leaves out what the hops drawn below it already show.
 */
export function traits(
  { entry, copies }: Occurrence,
  { brief = false } = {},
): Trait[] {
  const { complete, protocol, realized_by } = entry;
  const out: Trait[] = [];
  if (complete && realized_by.length === 0)
    out.push({ icon: "leaf", spoken: "Leaf", tone: "success" });
  else if (complete && !brief) out.push({ icon: "layers" });
  if (!brief)
    out.push(
      protocol ? { text: protocol, mono: true } : { text: "No protocol" },
    );
  if (copies.length > 1) out.push({ icon: "link-2", spoken: "Shared" });
  return out;
}

/** A hop in words. */
export function spokenHop(node: Occurrence): string {
  const { ref, complete } = node.entry;
  return [
    ref.label,
    complete ? "" : blocker(node.entry) ? "Blocker" : "Incomplete",
    ...traits(node).map(({ text, spoken }) => text ?? spoken),
    warning(node),
  ]
    .filter(Boolean)
    .join(", ");
}

/** The line under a hop's name: what it is, and what is wrong with it. */
function captionParts(node: Occurrence, limit: number): CaptionPart[] {
  const wrong = warning(node);
  return [
    ...traits(node, { brief: expanded(node, limit) }),
    ...(wrong
      ? [
          {
            icon: "triangle-exclamation-point",
            text: wrong,
            tone: "warning" as const,
          },
        ]
      : []),
  ];
}

/** Width of the tag with a hop's name, and an icon before it if something is
 * missing. */
function nameWidth(label: string, complete: boolean): number {
  return tagWidth(label) + (complete ? 0 : TAG_ICON.size + TAG_ICON.gap);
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

/** What a drawing needs of its frame for every name to fit. */
export function measure({ nodes, columns, rows }: Drawing, limit: number) {
  return {
    columns: columns.length,
    rows,
    /** Distance between columns for the names of the hops. */
    pitch: Math.max(
      ...nodes.map(({ node, entry, from, to }) => {
        const name = nameWidth(entry.ref.label, entry.complete);
        const caption = captionWidth(captionParts(node, limit));
        return (
          Math.max(
            name + 2 * WIRE_END,
            expanded(node, limit)
              ? caption && 2 * (CAPTION.aside + caption + CAPTION_END)
              : caption + 2 * CAPTION_END,
          ) / Math.abs(to - from)
        );
      }),
    ),
    /** Width of a box for the names of the components and their ports. */
    name: Math.max(
      ...columns.map(
        (key) =>
          monoWidth(keyWithinRoot(key), NODE_FONT_BASE_PX) + 2 * NAME_SIDE,
      ),
      ...nodes.flatMap((n) => ends(n, columns).map((p) => tagWidth(p.label))),
    ),
  };
}

/** A hop as the canvas draws it: a connection between two pins. */
interface HopEdge extends DiagramEdge {
  pins: PinnedEnds;
}
interface BreakdownScene extends DiagramScene {
  lines: DiagramLine[];
  edges: HopEdge[];
}

/**
 * The id of the nth visit to a place or to a connection. A transition matches
 * by id, so the first visit has the same one in every breakdown. No key has
 * an empty step in its path, so no other key looks like a later visit.
 */
function visitId(key: string, nth: number): string {
  return nth ? `${key}//${String(nth + 1)}` : key;
}

/** The id of a hop's edge in the scene. */
export function hopId(node: Occurrence): string {
  return visitId(connectionRefKey(node.entry.ref), node.copies.indexOf(node));
}

function hopEdge(
  { node, entry, from, to, row }: Placed,
  frame: Frame,
  selected: Occurrence,
  limit: number,
): HopEdge {
  const pin = (column: number): Point => ({
    x: columnX(frame, column),
    y: rowY(frame, row),
  });
  const length = Math.abs(to - from) * frame.pitch;
  const { ref, complete, protocol } = entry;
  // Lines leave from the middle of a name to the hops below it.
  const beside = expanded(node, limit);
  const parts = captionParts(node, limit);
  const excess =
    captionWidth(parts) -
    (beside
      ? length / 2 - CAPTION.aside - CAPTION_END
      : length - 2 * CAPTION_END);
  return {
    id: hopId(node),
    label: shorten(ref.label, length - 2 * WIRE_END - nameWidth("", complete)),
    from,
    to,
    arrow: "forward",
    pins: { a: pin(from), b: pin(to) },
    selected: node === selected,
    tone:
      entry === selected.entry
        ? "accent"
        : !complete || warning(node)
          ? "warning"
          : undefined,
    status: complete ? undefined : blocker(entry) ? "blocker" : "incomplete",
    caption: parts.length
      ? {
          // The protocol gives way to what does not fit.
          parts: parts.map((part) =>
            part.text && part.mono && excess > 0
              ? {
                  ...part,
                  text: shorten(part.text, monoWidth(part.text) - excess),
                }
              : part,
          ),
          beside,
        }
      : undefined,
    title: `${pathOf(entry)} · ${protocol ?? "No protocol"} · ${entry.from}/${entry.from_port ?? ""} → ${entry.to}/${entry.to_port ?? ""}`,
  };
}

const middleOf = ({ pins: { a, b } }: HopEdge): Point => ({
  x: (a.x + b.x) / 2,
  y: a.y,
});

/** The space each part of a hop takes up, apart from its wire. */
export function occupied(hop: HopEdge) {
  const { label, status, caption, pins } = hop;
  const { x, y } = middleOf(hop);
  const box = (left: number, top: number, width: number, height: number) =>
    ({ x: left, y: top, width, height }) satisfies Box;
  const name = nameWidth(label, !status);
  const words = captionWidth(caption?.parts ?? []);
  const { a, b } = pins;
  const tip = b.x - (Math.sign(b.x - a.x) * PIN_SIZE) / 2;
  return {
    name: box(x - name / 2, y - TAG.height / 2, name, TAG.height),
    caption: caption
      ? box(
          caption.beside ? x + CAPTION.aside : x - words / 2,
          y + CAPTION.top,
          words,
          CAPTION.height,
        )
      : null,
    pins: [a, b].map((pin) =>
      box(pin.x - PIN_SIZE / 2, y - PIN_SIZE / 2, PIN_SIZE, PIN_SIZE),
    ),
    head: box(b.x > a.x ? tip - ARROW_LENGTH : tip, y - 3, ARROW_LENGTH, 6),
  };
}

/**
 * The way from a hop down to one that realizes it. When parallel hops occupy
 * several rows, a straight line down the middle would make one sibling look
 * like a child of another. It then runs beside the names in between.
 *
 * It always has the same corners, some of them in one place, so that a
 * transition can move them.
 */
function descent(
  frame: Frame,
  hops: readonly HopEdge[],
  parent: HopEdge,
  hop: HopEdge,
): Point[] {
  const from = middleOf(parent);
  const to = middleOf(hop);
  const top = from.y + frame.rowPitch / 2;
  const bottom = to.y - frame.rowPitch / 2;
  const run =
    top === bottom
      ? to.x
      : clearRun(
          hops
            .filter(({ pins: { a } }) => a.y > top && a.y < bottom)
            .flatMap((between) => {
              const { name, caption, pins, head } = occupied(between);
              return [name, ...(caption ? [caption] : []), ...pins, head];
            })
            .map(({ x, width }) => ({ cx: x + width / 2, width })),
          to.x,
          from.x,
          // A hop further down gets its own run, straight above it.
          hops.filter((h) => h.pins.a.y > to.y).map((h) => middleOf(h).x),
          [6, 3],
        );
  return [
    { x: from.x, y: from.y + TAG.height / 2 },
    { x: from.x, y: top },
    { x: run, y: top },
    { x: run, y: bottom },
    { x: to.x, y: bottom },
    { x: to.x, y: to.y - TAG.height / 2 - TIP },
  ];
}

/**
 * The ports to show on each column's box. The selected hop's ends show its
 * own ports, and the other boxes those used in the same layer, one for the
 * hops to each side. A single port sits in the middle of the lower edge, where
 * the guide to its hop starts. Two are in the corners to the sides that their
 * hops leave to.
 */
function portsOf(
  { nodes, columns }: Drawing,
  selected: Occurrence,
  box: Frame["box"],
): DiagramPort[][] {
  const shown = (
    label: string,
    side: "left" | "right" | "bottom",
    offset = 0.5,
  ): DiagramPort => ({
    label,
    role: "peer",
    spot: { side, offset },
    visible: true,
  });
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
    const left = used.find((e) => e.side === "left")?.label;
    const right = used.find((e) => e.side === "right")?.label;
    const only = left ?? right;
    if (only === undefined) return [];
    if (left === undefined || right === undefined || left === right)
      return [shown(only, "bottom")];
    const beside = tagWidth(left) + tagWidth(right) < box.width - TAG.padding;
    // A low box has no second line for them under its name.
    if (!beside && box.height <= LOW_BOX) return [shown(only, "bottom")];
    // Ports keep away from corners. A tag too short to fill one from there
    // stands clear of it.
    const corner = (label: string) => {
      const half = tagWidth(label) / 2;
      const fills = half >= PORT_CORNER_INSET * box.width;
      return (half + (fills ? 0 : TAG.padding)) / box.width;
    };
    return [
      beside
        ? shown(left, "bottom", corner(left))
        : shown(left, "left", 1 - (1.5 * TAG.height + 1) / box.height),
      shown(right, "bottom", 1 - corner(right)),
    ];
  });
}

/**
 * The breakdown of `graph` as the canvas draws it, down to layer `limit`,
 * with one of its hops selected.
 */
export function breakdownScene(
  graph: Breakdown,
  drawing: Drawing,
  frame: Frame,
  selected: Occurrence,
  limit: number,
): BreakdownScene {
  const ports = portsOf(drawing, selected, frame.box);
  const nodes = drawing.columns.map((key, index): DiagramNode => {
    const component = graph.components.get(key);
    return {
      id: visitId(key, drawing.visits[index] ?? 0),
      index,
      label: shorten(
        keyWithinRoot(key),
        frame.box.width - 2 * NAME_SIDE,
        NODE_FONT_BASE_PX,
      ),
      title: key,
      box: {
        ...frame.box,
        x: frame.line.x + index * frame.pitch,
        y: frame.line.y,
        textAlign: "center",
      },
      ...(component && {
        icon: component.icon ?? "",
        color: component.color,
        border: component.border,
        font: component.font,
      }),
      ports: ports[index] ?? [],
      selected: false,
      dimmed: false,
      reparentTarget: false,
      handles: "none",
    };
  });

  const edges = drawing.nodes.map((placed) =>
    hopEdge(placed, frame, selected, limit),
  );
  const hops = new Map(drawing.nodes.map(({ node }, i) => [node, edges[i]]));

  // From each box down to the last hop at its column, in the accent colour as
  // far as the selected hop. At the boxes that it does not touch that piece
  // has no length, so that a transition can make it grow.
  const chosen = hops.get(selected);
  const guides = nodes.flatMap(({ id, index }): DiagramLine[] => {
    const at = (y: number) => ({ x: columnX(frame, index), y });
    const top = frame.line.y + frame.line.height;
    const turn =
      chosen?.from === index || chosen?.to === index ? chosen.pins.a.y : top;
    const end = rowY(frame, drawing.lastRows[index] ?? 0) + GUIDE_END;
    return [
      { id: `guide ${id}`, kind: "guide", points: [at(turn), at(end)] },
      {
        id: `chosen ${id}`,
        kind: "guide",
        points: [at(top), at(turn)],
        tone: "accent",
      },
    ];
  });

  // They share the stem below their parent: the way to the selected hop is
  // drawn over the ones to incomplete hops, and those over the rest.
  const lineage = new Set(ancestry(selected));
  const rank = ({ tone }: DiagramLine) =>
    tone === "accent" ? 2 : tone === "warning" ? 1 : 0;
  const realizations = drawing.nodes
    .flatMap(({ node, entry }): DiagramLine[] => {
      const hop = hops.get(node);
      const parent = node.parent && hops.get(node.parent);
      if (!hop || !parent) return [];
      return [
        {
          id: hop.id,
          kind: "realization",
          points: descent(frame, edges, parent, hop),
          tone: lineage.has(node)
            ? "accent"
            : entry.complete
              ? undefined
              : "warning",
        },
      ];
    })
    .sort((a, b) => rank(a) - rank(b));

  return {
    nodes,
    lines: [...guides, ...realizations],
    edges,
    notes: [],
    overlays: [],
  };
}
