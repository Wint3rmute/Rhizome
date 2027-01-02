// A diagram scene is the only input the shared canvas draws. What a view or the
// breakdown of a connection shows comes from Rust, and hosts add how it looks
// right now, such as what is selected. Where all of it goes comes from Rust too
// (see `drawingOf`). The canvas never loads a view, owns the camera, or decides
// what a pointer event means. Node and edge ids are strings so a later tween can
// keep the same DOM node across frames; paint order is the array order.
import type {
  Scene,
  SceneCaption,
  SceneEdge,
  SceneLine,
  SceneNode,
  SceneNote,
  ScenePort,
} from "rhizome";
import type { diagramDiagnostics } from "./diagramDiagnostics";
import type { Box, Point } from "./geometry";

export type DiagramNodeHandles = "none" | "connect" | "resize" | "both";

export interface DiagramPort extends ScenePort {
  /** Fade of a shown port mid-transition (absent: fully shown). */
  opacity?: number | undefined;
}

/** Callbacks speak a node's `index`; `{#each}` keys must use its `id`. */
export interface DiagramNode extends SceneNode {
  ports: DiagramPort[];
  /** A warning can appear or clear while its box stays on screen. */
  badgeOpacity?: number | undefined;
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
}

export interface EdgeCaption extends SceneCaption {
  /** Fade of a caption that changes mid-transition (absent: fully shown). */
  opacity?: number | undefined;
}

export interface DiagramEdge extends SceneEdge {
  /** The selected connection is realized by this one: the canvas pulses it. */
  realizing?: boolean | undefined;
  opacity?: number | undefined;
  caption?: EdgeCaption;
}

export interface DiagramLine extends SceneLine {
  opacity?: number | undefined;
  /** Animate a guide from its drawn path to a connection's route. */
  tweenPath?: (path: string) => string;
}

export interface DiagramNote extends SceneNote {
  index: number;
  selected: boolean;
  opacity?: number | undefined;
}

export type DiagramOverlay =
  | { type: "marquee"; box: Box }
  | { type: "rubber-band"; from: Point; to: Point };

export interface DiagramScene {
  /** Kept out of the geometry sent to draw_scene on each frame. */
  findings?: ReturnType<typeof diagramDiagnostics> | undefined;
  nodes: DiagramNode[];
  lines?: DiagramLine[] | undefined;
  edges: DiagramEdge[];
  notes: DiagramNote[];
  overlays: DiagramOverlay[];
}

/** What a view shows where nobody can edit it. */
export function buildReadOnlyScene(
  shown: Scene,
  /** Nodes to dim, where a click on one opens its own view: those without. */
  dimmed: (node: SceneNode) => boolean = () => false,
  findings?: DiagramScene["findings"],
): DiagramScene {
  return {
    findings,
    nodes: shown.nodes.map((node) => ({
      ...node,
      ...(findings ? { hasWarnings: findings.nodes.has(node.index) } : {}),
      selected: false,
      dimmed: dimmed(node),
      reparentTarget: false,
      handles: "none",
    })),
    lines: shown.lines,
    edges: shown.edges,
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
    findings?: DiagramScene["findings"];
    selectedNodeIndexes: ReadonlySet<number>;
    /** `"all"` while a connection drag is active — every node shows side handles and all of its ports, as something to drop on. Otherwise the set of indexes that show side handles. Resize handles are always on. */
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
    overlays.push({ type: "rubber-band", ...state.rubberBand });
  }

  return {
    findings: state.findings,
    nodes: shown.nodes.map((node) => ({
      ...node,
      hasWarnings: state.findings?.nodes.has(node.index) ?? false,
      ports:
        connectHandles === "all"
          ? node.ports.map((port) => ({ ...port, visible: true }))
          : node.ports,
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
