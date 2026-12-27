// A diagram scene is the only input the shared canvas draws. What a view shows
// comes from Rust (`view_scene`), and hosts add how it looks right now, such as
// what is selected. The canvas never loads a view, owns the camera, or decides
// what a pointer event means. Node and edge ids are strings so a later tween
// can keep the same DOM node across frames; paint order is the array order.
import type {
  Scene,
  SceneEdge,
  SceneNode,
  SceneNote,
  ScenePort,
} from "rhizome";
import {
  arrowheadPoints,
  type Box,
  computePortPositions,
  computeVisibleConnections,
  connectionLabelPoint,
  type ConnectionOrientation,
  elbowKnee,
  elbowPath,
  type PinnedEnds,
  type Point,
  type PortAnchor,
  type PortGeometry,
  type PortTag,
  type FontSize,
  type TextAlign,
} from "./geometry";
import { type CaptionPart, tagWidth } from "./tag";

export type DiagramNodeHandles = "none" | "connect" | "resize" | "both";

/** A label mid-transition: where it is coming from, `t` of the way along. */
export interface LabelTween {
  from: TextAlign;
  /** Size the label is leaving; absent means "medium". */
  fromFontSize?: FontSize | undefined;
  t: number;
}

export interface DiagramPort extends ScenePort {
  /** Fade of a shown port mid-transition (absent: fully shown). */
  opacity?: number | undefined;
}

/** Callbacks speak a node's `index`; `{#each}` keys must use its `id`. */
export interface DiagramNode extends SceneNode {
  ports: DiagramPort[];
  selected: boolean;
  /** A Flow step points the reader here: a bold tinted frame, stronger
   * than a selection, drawn by the canvas around the part. */
  spotlight?: boolean | undefined;
  /** Read-only "no detail view" affordance. Not a glow. */
  dimmed: boolean;
  reparentTarget: boolean;
  handles: DiagramNodeHandles;
  /** 1 while resting. Below 1 only while a transition is fading this node. */
  opacity?: number | undefined;
  /** Only while a transition changes `box.textAlign` or `box.fontSize`: the
   * alignment and size the label is leaving and the tween's progress, so the
   * renderer can slide and grow/shrink it. */
  labelTween?: LabelTween | undefined;
  /** Tooltip, for a label that is shortened to fit. */
  title?: string | undefined;
}

/** A colour with a meaning of its own, apart from the selection. */
export type DiagramTone = "accent" | "warning";

/** Icons and words under a connection's name. */
export interface EdgeCaption {
  parts: CaptionPart[];
  /** Beside the middle of the name, where lines leave it. */
  beside: boolean;
  /** Fade of a caption that changes mid-transition (absent: fully shown). */
  opacity?: number | undefined;
}

export interface DiagramEdge extends Omit<SceneEdge, "connection"> {
  selected: boolean;
  /** The selected connection is realized by this one: the canvas pulses it. */
  realizing?: boolean | undefined;
  opacity?: number | undefined;
  /** Runs between two pins in open space, not between the outlines of `from`
   * and `to`. A connection's breakdown draws its hops like this, each below
   * the boxes it joins. */
  pins?: PinnedEnds | undefined;
  tone?: DiagramTone | undefined;
  /** Not realized down to a leaf protocol, or the reason that others are
   * not. Marked in front of the name. */
  status?: "incomplete" | "blocker" | undefined;
  caption?: EdgeCaption | undefined;
  title?: string | undefined;
}

/** A line that is no connection: a guide leads from a component to the hops
 * below it, a realization from a connection to one that realizes it. */
export interface DiagramLine {
  id: string;
  kind: "guide" | "realization";
  /** Turns at right angles only. */
  points: Point[];
  tone?: DiagramTone | undefined;
  opacity?: number | undefined;
}

export interface DiagramNote extends SceneNote {
  index: number;
  selected: boolean;
  opacity?: number | undefined;
}

export type DiagramOverlay =
  | { type: "marquee"; box: Box }
  | {
      type: "rubber-band";
      from: { x: number; y: number };
      to: { x: number; y: number };
      orientation: ConnectionOrientation;
    };

export interface DiagramScene {
  nodes: DiagramNode[];
  /** Drawn over the nodes and under the edges. */
  lines?: DiagramLine[] | undefined;
  edges: DiagramEdge[];
  notes: DiagramNote[];
  overlays: DiagramOverlay[];
}

/**
 * Port labels named by `edges` at `nodeIndex`. A port renders only when a
 * drawn edge names it (or a connect drag is revealing drop targets) —
 * ports whose connections are not in this view stay hidden instead of
 * cluttering the outline, no matter what is selected.
 */
export function portsUsedByEdges(
  edges: readonly Pick<DiagramEdge, "from" | "to" | "fromPort" | "toPort">[],
  nodeIndex: number,
): Set<string> {
  const out = new Set<string>();
  for (const edge of edges) {
    if (edge.from === nodeIndex && edge.fromPort !== undefined) {
      out.add(edge.fromPort);
    }
    if (edge.to === nodeIndex && edge.toPort !== undefined) {
      out.add(edge.toPort);
    }
  }
  return out;
}

/**
 * Per-port fade during view transitions, riding the naming edges' own
 * opacities. A port renders only when a drawn edge names it (see
 * `portsUsedByEdges`); while a transition crossfades that edge, the port
 * dot/label must ride the same tween — otherwise the port sits at full
 * opacity until the edge vanishes, then blinks out (or blinks in while
 * its edge fades up). The strongest naming edge wins, so a port shared by
 * a staying edge and a leaving one never dips. Resting edges carry no
 * opacity, which counts as 1 (fully shown).
 */
export function portLabelOpacity(
  edges: readonly Pick<
    DiagramEdge,
    "from" | "to" | "fromPort" | "toPort" | "opacity"
  >[],
  nodeIndex: number,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const edge of edges) {
    const opacity = edge.opacity ?? 1;
    if (edge.from === nodeIndex && edge.fromPort !== undefined) {
      out.set(edge.fromPort, Math.max(out.get(edge.fromPort) ?? 0, opacity));
    }
    if (edge.to === nodeIndex && edge.toPort !== undefined) {
      out.set(edge.toPort, Math.max(out.get(edge.toPort) ?? 0, opacity));
    }
  }
  return out;
}

/** What the drawn edges say about one node's ports; see {@link portEdgeSummary}. */
export interface PortEdgeInfo {
  /** Labels a drawn edge names ({@link portsUsedByEdges}). */
  used: Set<string>;
  /** Fade per label ({@link portLabelOpacity}). */
  fades: Map<string, number>;
  /** Labels a selected edge names. */
  selected: Set<string>;
}

/**
 * {@link portsUsedByEdges}, {@link portLabelOpacity} and the selected-edge
 * variant for every node at once, in one pass over the edges. The canvas
 * needs all three per node on every render (every frame of a transition);
 * asking per node walked every edge once per node, three times over.
 */
export function portEdgeSummary(
  edges: readonly Pick<
    DiagramEdge,
    "from" | "to" | "fromPort" | "toPort" | "opacity" | "selected"
  >[],
): Map<number, PortEdgeInfo> {
  const out = new Map<number, PortEdgeInfo>();
  const note = (
    nodeIndex: number,
    label: string,
    opacity: number,
    selected: boolean,
  ): void => {
    let info = out.get(nodeIndex);
    if (!info) {
      info = { used: new Set(), fades: new Map(), selected: new Set() };
      out.set(nodeIndex, info);
    }
    info.used.add(label);
    info.fades.set(label, Math.max(info.fades.get(label) ?? 0, opacity));
    if (selected) info.selected.add(label);
  };
  for (const edge of edges) {
    const opacity = edge.opacity ?? 1;
    if (edge.fromPort !== undefined) {
      note(edge.from, edge.fromPort, opacity, edge.selected);
    }
    if (edge.toPort !== undefined) {
      note(edge.to, edge.toPort, opacity, edge.selected);
    }
  }
  return out;
}

/** Each node's box by arena index; the last node on an index wins. */
export function boxesByIndex(
  nodes: readonly DiagramNode[],
): Map<number, DiagramNode["box"]> {
  return new Map(nodes.map((node) => [node.index, node.box]));
}

const NO_LABELS: ReadonlySet<string> = new Set();
const NO_FADES: ReadonlyMap<string, number> = new Map();

/** A node with its ports placed on its outline (node-local). */
export interface NodePortLayout {
  node: DiagramNode;
  ports: PortGeometry[];
  /** Labels the view marks as shown (`port.visible`). */
  shown: ReadonlySet<string>;
  /** Mid-transition fade of shown ports that carry one (`port.opacity`). */
  fades: ReadonlyMap<string, number>;
}

/**
 * Places every node's ports once per render: the node-local spots the port
 * layer draws, and the world-space anchors edges follow, keyed by node index
 * then port label. A node without ports adds no anchors, so it never hides an
 * earlier node's anchors under a shared index (a fading-out node can carry an
 * index from the previous model).
 */
export function layoutScenePorts(nodes: readonly DiagramNode[]): {
  perNode: NodePortLayout[];
  anchors: Map<number, Map<string, PortAnchor>>;
} {
  const anchors = new Map<number, Map<string, PortAnchor>>();
  const perNode = nodes.map((node) => {
    if (node.ports.length === 0) {
      return { node, ports: [], shown: NO_LABELS, fades: NO_FADES };
    }
    const ports = computePortPositions(
      node.box.width,
      node.box.height,
      node.ports,
    );
    const inner = new Map<string, PortAnchor>();
    for (const port of ports) {
      inner.set(port.label, {
        x: node.box.x + port.x,
        y: node.box.y + port.y,
        side: port.side,
      });
    }
    anchors.set(node.index, inner);
    const shown = new Set(
      node.ports.filter((port) => port.visible).map((p) => p.label),
    );
    const fades = node.ports.some((port) => port.opacity !== undefined)
      ? new Map(
          node.ports.flatMap((port) =>
            port.opacity !== undefined ? [[port.label, port.opacity]] : [],
          ),
        )
      : NO_FADES;
    return { node, ports, shown, fades };
  });
  return { perNode, anchors };
}

/** What an edge is drawn from. */
export interface DrawnEdge {
  conn: DiagramEdge;
  path: string;
  heads: string[];
  /** Middle of the name. */
  name: Point;
}

/**
 * Routes every edge whose two boxes are in the scene. Its name keeps clear of
 * the port tags and arrowheads at the ends. Between pins it stays in the very
 * middle, where the lines from and to other connections meet it.
 */
export function layoutSceneEdges(
  edges: DiagramEdge[],
  boxes: ReadonlyMap<number, Box>,
  anchors: ReadonlyMap<number, ReadonlyMap<string, PortAnchor>>,
): DrawnEdge[] {
  const portAt = (index: number, label: string) =>
    anchors.get(index)?.get(label);
  // The label tag a connection end's port draws, so the connection label can
  // keep clear of it (see connectionLabelPoint).
  const portTag = (
    index: number,
    label: string | undefined,
  ): PortTag | undefined => {
    if (label === undefined) return undefined;
    const port = portAt(index, label);
    return port && { side: port.side, width: tagWidth(label) };
  };
  return computeVisibleConnections(
    edges,
    (index) => boxes.get(index),
    portAt,
  ).map(({ conn, a, b, orientation, endOrientation }): DrawnEdge => {
    const { arrow } = conn;
    const ends = {
      a: portTag(conn.from, conn.fromPort),
      b: portTag(conn.to, conn.toPort),
      arrowA: arrow === "backward" || arrow === "both",
      arrowB: arrow === "forward" || arrow === "both",
    };
    return {
      conn,
      path: elbowPath(
        a.x,
        a.y,
        b.x,
        b.y,
        orientation,
        10,
        endOrientation,
        elbowKnee(a, b, orientation, endOrientation, ends),
      ),
      // Marker heads would be painted in their own viewport and ignore the
      // group's opacity, so a fading connection would leave a solid arrow
      // behind. These are drawn in the same group as the line.
      heads: [
        ...(ends.arrowB ? [arrowheadPoints(b, a, endOrientation)] : []),
        ...(ends.arrowA ? [arrowheadPoints(a, b, orientation)] : []),
      ],
      name: connectionLabelPoint(
        a,
        b,
        orientation,
        endOrientation,
        conn.pins ? undefined : ends,
      ),
    };
  });
}

/** What a view shows where nobody can edit it. */
export function buildReadOnlyScene(
  shown: Scene,
  /** Nodes to dim, where a click on one opens its own view: those without. */
  dimmed: (node: SceneNode) => boolean = () => false,
): DiagramScene {
  return {
    nodes: shown.nodes.map((node) => ({
      ...node,
      selected: false,
      dimmed: dimmed(node),
      reparentTarget: false,
      handles: "none",
    })),
    edges: shown.edges.map((edge) => ({ ...edge, selected: false })),
    notes: shown.notes.map((note, index) => ({
      ...note,
      index,
      selected: false,
    })),
    overlays: [],
  };
}

/** What a view shows in the editor, with what the user is doing to it. */
export function buildEditorScene(
  shown: Scene,
  state: {
    selectedNodeIndexes: ReadonlySet<number>;
    /** `"all"` while a connection drag is active — every node shows side handles. Otherwise the set of indexes that do. Resize handles are always on. */
    connectHandles: ReadonlySet<number> | "all";
    selectedNoteIndexes: ReadonlySet<number>;
    reparentTargetIndex: number | null;
    selectedEdgeLabel: string | null;
    /** Labels of everything that realizes the selected connection. */
    realizingEdgeLabels: ReadonlySet<string>;
    marquee?: Box | null;
    rubberBand?: { from: Point; to: Point } | null;
  },
): DiagramScene {
  const { connectHandles } = state;
  const overlays: DiagramOverlay[] = [];
  if (state.marquee) overlays.push({ type: "marquee", box: state.marquee });
  if (state.rubberBand) {
    overlays.push({
      type: "rubber-band",
      ...state.rubberBand,
      orientation: "horizontal",
    });
  }

  return {
    nodes: shown.nodes.map((node) => ({
      ...node,
      selected: state.selectedNodeIndexes.has(node.index),
      dimmed: false,
      reparentTarget: node.index === state.reparentTargetIndex,
      handles:
        connectHandles === "all" || connectHandles.has(node.index)
          ? "both"
          : "resize",
    })),
    edges: shown.edges.map((edge) => ({
      ...edge,
      selected: edge.label === state.selectedEdgeLabel,
      realizing: state.realizingEdgeLabels.has(edge.label),
    })),
    notes: shown.notes.map((note, index) => ({
      ...note,
      index,
      selected: state.selectedNoteIndexes.has(index),
    })),
    overlays,
  };
}
