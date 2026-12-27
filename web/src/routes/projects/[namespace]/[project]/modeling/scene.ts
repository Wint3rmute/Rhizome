// A diagram scene is the only input the shared canvas draws. Hosts build one
// (read-only viewers, the modeling page, a connection's breakdown) and
// the canvas never loads a view, owns the camera, or decides what a pointer
// event means. Node and edge ids are strings so a later tween can keep the
// same DOM node across frames; paint order is the array order, which the
// read-only builder fills from the full parent chain (an unplaced intermediate
// parent still counts toward depth).
import {
  arrowheadPoints,
  type Box,
  computePortPositions,
  computeRenderOrder,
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
import type {
  DiagramStaticAnnotation,
  DiagramStaticBox,
  DiagramStaticComponent,
  DiagramStaticConnection,
  DiagramStaticPort,
} from "./types";
import { connectionArrow } from "./connectionProjection";
import { type CaptionPart, tagWidth } from "./tag";

export type DiagramNodeHandles = "none" | "connect" | "resize" | "both";

/** A label mid-transition: where it is coming from, `t` of the way along. */
export interface LabelTween {
  from: TextAlign;
  /** Size the label is leaving; absent means "medium". */
  fromFontSize?: FontSize | undefined;
  t: number;
}

export interface DiagramNode {
  id: string;
  /** Arena index. Callbacks speak this; `{#each}` keys must not. */
  index: number;
  label: string;
  box: Box & { textAlign: TextAlign; fontSize?: FontSize | undefined };
  parentIndex?: number;
  icon?: string | undefined;
  color?: string | undefined;
  border?: string | undefined;
  font?: string | undefined;
  selected: boolean;
  /** A Flow step points the reader here: a bold tinted frame, stronger
   * than a selection, drawn by the canvas around the part. */
  spotlight?: boolean | undefined;
  /** Read-only "no detail view" affordance. Not a glow. */
  dimmed: boolean;
  reparentTarget: boolean;
  ports: DiagramStaticPort[];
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

export interface DiagramEdge {
  id: string;
  label: string;
  from: number;
  to: number;
  /** Port labels the connection endpoints name, when typed. Edges anchor
   * to those port dots when the ports are placed (prototype: follow-the-dot). */
  fromPort?: string | undefined;
  toPort?: string | undefined;
  selected: boolean;
  /** The selected connection is realized by this one: the canvas pulses it. */
  realizing?: boolean | undefined;
  opacity?: number | undefined;
  /** No arrowhead. Without one of these three, it is at the end (`b`). They
   * follow from the roles of the ports (SPEC/view-rendering.md §6.1). */
  noArrow?: boolean | undefined;
  /** Arrowhead at the start (`a`) instead of the end. */
  reverseArrow?: boolean | undefined;
  /** Two arrowheads, one at each end. */
  doubleArrow?: boolean | undefined;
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

export interface DiagramNote {
  id: string;
  index: number;
  text: string;
  x: number;
  y: number;
  scale: number;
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

export function diagramEdgeId(
  label: string,
  from: number | string,
  to: number | string,
): string {
  return `${label}:${String(from)}:${String(to)}`;
}

export function diagramNoteId(index: number): string {
  return `note-${String(index)}`;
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
      node.ports.filter((port) => port.visible === true).map((p) => p.label),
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
    const arrow = conn.noArrow !== true;
    const ends = {
      a: portTag(conn.from, conn.fromPort),
      b: portTag(conn.to, conn.toPort),
      arrowA:
        arrow && (conn.reverseArrow === true || conn.doubleArrow === true),
      arrowB:
        arrow && (conn.doubleArrow === true || conn.reverseArrow !== true),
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

function textAlignOf(align: TextAlign | undefined): TextAlign {
  return align ?? "center";
}

// Merges a component's own ports with indexed spots: the component owns
// label/role/protocol, the index overlays outline spots and per-view
// visibility by label (and may
// contribute whole ports the component does not declare). Either side may
// be absent.
function mergePorts(
  base: DiagramStaticPort[] | undefined,
  indexed: DiagramStaticPort[] | undefined,
): DiagramStaticPort[] {
  const out: DiagramStaticPort[] = (base ?? []).map((port) => {
    const entry = indexed?.find((other) => other.label === port.label);
    const spot = entry?.spot ?? port.spot;
    const visible = entry?.visible === true || port.visible === true;
    return {
      label: port.label,
      role: port.role,
      ...(port.protocol ? { protocol: port.protocol } : {}),
      ...(spot !== undefined ? { spot } : {}),
      ...(visible ? { visible } : {}),
    };
  });
  for (const port of indexed ?? []) {
    if (!out.some((existing) => existing.label === port.label)) {
      out.push({
        label: port.label,
        role: port.role,
        ...(port.protocol ? { protocol: port.protocol } : {}),
        ...(port.spot !== undefined ? { spot: port.spot } : {}),
        ...(port.visible === true ? { visible: true } : {}),
      });
    }
  }
  return out;
}

function noteOf(
  ann: { text: string; x: number; y: number; scale?: number },
  index: number,
  selected: boolean,
): DiagramNote {
  return {
    id: diagramNoteId(index),
    index,
    text: ann.text,
    x: ann.x,
    y: ann.y,
    scale: ann.scale ?? 1,
    selected,
  };
}

export function buildReadOnlyScene(input: {
  components: DiagramStaticComponent[];
  connections: DiagramStaticConnection[];
  boxes: Record<number, DiagramStaticBox>;
  annotations?: DiagramStaticAnnotation[];
  selected?: ReadonlySet<number>;
  linked?: ReadonlySet<number>;
  /** When set, nodes absent from `linked` are dimmed. Explore/embed pass this only when a click handler exists, matching the old opacity rule. */
  dimUnlinked?: boolean;
  /** Stable component keys, index-aligned with `components`. View transitions match on these, not arena indexes. */
  ids?: readonly string[];
  /** Port data by component index, for labels and edge anchoring.
   * Required so every diagram renders ports the same way — pass `{}` when
   * the caller has no port data. Read-only scenes never show dots. */
  portsByIndex: Record<number, DiagramStaticPort[]>;
}): DiagramScene {
  const selected = input.selected ?? new Set<number>();
  const linked = input.linked ?? new Set<number>();
  const parentOf = (index: number): number | undefined =>
    input.components[index]?.parent_component_index;

  const placed = Object.keys(input.boxes)
    .map(Number)
    .filter((index) => input.components[index] !== undefined);
  const order = computeRenderOrder(placed, parentOf);

  const nodes: DiagramNode[] = order.flatMap((index) => {
    const component = input.components[index];
    const placedBox = input.boxes[index];
    if (!component || !placedBox) return [];
    const node: DiagramNode = {
      id: input.ids?.[index] ?? String(index),
      index,
      label: component.label,
      box: { ...placedBox, textAlign: textAlignOf(placedBox.textAlign) },
      selected: selected.has(index),
      dimmed: input.dimUnlinked === true && !linked.has(index),
      reparentTarget: false,
      ports: mergePorts(component.ports, input.portsByIndex[index]),
      handles: "none",
    };
    if (component.parent_component_index !== undefined) {
      node.parentIndex = component.parent_component_index;
    }
    if (component.icon) node.icon = component.icon;
    if (component.color) node.color = component.color;
    if (component.border) node.border = component.border;
    if (component.font) node.font = component.font;
    return [node];
  });

  return {
    nodes,
    edges: input.connections.map((conn) => {
      const fromKey = input.ids?.[conn.from] ?? String(conn.from);
      const toKey = input.ids?.[conn.to] ?? String(conn.to);
      const edge: DiagramEdge = {
        id: diagramEdgeId(conn.label, fromKey, toKey),
        label: conn.label,
        from: conn.from,
        to: conn.to,
        selected: false,
      };
      // ConnectionJS (wasm) carries `from_port`/`to_port` getters that the
      // static type does not declare — read them structurally so read-only
      // edges anchor to port dots exactly like editor edges do.
      const typed = conn as unknown as {
        from_port?: string | null;
        to_port?: string | null;
      };
      const fromPort = conn.fromPort ?? typed.from_port ?? undefined;
      const toPort = conn.toPort ?? typed.to_port ?? undefined;
      if (fromPort !== undefined) edge.fromPort = fromPort;
      if (toPort !== undefined) edge.toPort = toPort;
      const delegation =
        conn.isDelegation ??
        (conn as unknown as { is_delegation?: boolean }).is_delegation ??
        false;
      const arrow = connectionArrow({
        from: conn.from,
        to: conn.to,
        fromPort,
        toPort,
        isDelegation: delegation,
        parentOf,
        roleOf: (index: number, label: string | undefined) => {
          const port = [
            ...(input.components[index]?.ports ?? []),
            ...(input.portsByIndex[index] ?? []),
          ].find((p) => p.label === label);
          // Prefer the raw role: an omitted one gives no direction, while an
          // explicit `peer` draws both heads. Hand-written stories predate
          // `roleRaw` and carry only the normalized `role`.
          return port !== undefined && "roleRaw" in port
            ? (port.roleRaw ?? undefined)
            : port?.role;
        },
      });
      if (arrow === "none") edge.noArrow = true;
      else if (arrow === "backward") edge.reverseArrow = true;
      else if (arrow === "both") edge.doubleArrow = true;
      return edge;
    }),
    notes: (input.annotations ?? []).map((ann, index) =>
      noteOf(ann, index, false),
    ),
    overlays: [],
  };
}

export interface EditorSceneNodeInput {
  id: string;
  index: number;
  label: string;
  box: Box & {
    textAlign?: TextAlign | undefined;
    fontSize?: FontSize | undefined;
  };
  parentIndex?: number | undefined;
  icon?: string | undefined;
  color?: string | undefined;
  border?: string | undefined;
  font?: string | undefined;
  ports?: DiagramStaticPort[] | undefined;
}

export interface EditorSceneEdgeInput {
  label: string;
  from: number;
  to: number;
  /** Stable endpoint keys. View transitions match edges on these, not arena indexes. */
  fromKey?: string | undefined;
  toKey?: string | undefined;
  fromPort?: string | undefined;
  toPort?: string | undefined;
  noArrow?: boolean | undefined;
  reverseArrow?: boolean | undefined;
  doubleArrow?: boolean | undefined;
}

export function buildEditorScene(input: {
  /** Already in paint order. The page's render order walks the full model, which a scene of only placed nodes cannot reconstruct. */
  nodes: EditorSceneNodeInput[];
  edges: EditorSceneEdgeInput[];
  notes: { text: string; x: number; y: number; scale?: number }[];
  selectedNodeIndexes: ReadonlySet<number>;
  /** `"all"` while a connection drag is active — every node shows side handles. Otherwise the set of indexes that do. Resize handles are always on. */
  connectHandles: ReadonlySet<number> | "all";
  selectedNoteIndexes: ReadonlySet<number>;
  reparentTargetIndex: number | null;
  selectedEdgeLabel: string | null;
  /** Labels of everything that realizes the selected connection. */
  realizingEdgeLabels: ReadonlySet<string>;
  marquee?: Box | null;
  rubberBand?: {
    from: { x: number; y: number };
    to: { x: number; y: number };
    orientation?: ConnectionOrientation;
  } | null;
}): DiagramScene {
  const connectHandles = input.connectHandles;
  const overlays: DiagramOverlay[] = [];
  if (input.marquee) {
    overlays.push({ type: "marquee", box: input.marquee });
  }
  if (input.rubberBand) {
    overlays.push({
      type: "rubber-band",
      from: input.rubberBand.from,
      to: input.rubberBand.to,
      orientation: input.rubberBand.orientation ?? "horizontal",
    });
  }

  return {
    nodes: input.nodes.map((node) => {
      const showConnect =
        connectHandles === "all" || connectHandles.has(node.index);
      const built: DiagramNode = {
        id: node.id,
        index: node.index,
        label: node.label,
        box: { ...node.box, textAlign: textAlignOf(node.box.textAlign) },
        selected: input.selectedNodeIndexes.has(node.index),
        dimmed: false,
        reparentTarget: node.index === input.reparentTargetIndex,
        ports: node.ports ?? [],
        handles: showConnect ? "both" : "resize",
      };
      if (node.parentIndex !== undefined) built.parentIndex = node.parentIndex;
      if (node.icon) built.icon = node.icon;
      if (node.color) built.color = node.color;
      if (node.border) built.border = node.border;
      if (node.font) built.font = node.font;
      return built;
    }),
    edges: input.edges.map((edge) => {
      const built: DiagramEdge = {
        id: diagramEdgeId(
          edge.label,
          edge.fromKey ?? edge.from,
          edge.toKey ?? edge.to,
        ),
        label: edge.label,
        from: edge.from,
        to: edge.to,
        selected: edge.label === input.selectedEdgeLabel,
        realizing: input.realizingEdgeLabels.has(edge.label),
      };
      if (edge.fromPort !== undefined) built.fromPort = edge.fromPort;
      if (edge.toPort !== undefined) built.toPort = edge.toPort;
      if (edge.noArrow === true) built.noArrow = true;
      if (edge.reverseArrow === true) built.reverseArrow = true;
      if (edge.doubleArrow === true) built.doubleArrow = true;
      return built;
    }),
    notes: input.notes.map((note, index) =>
      noteOf(note, index, input.selectedNoteIndexes.has(index)),
    ),
    overlays,
  };
}
