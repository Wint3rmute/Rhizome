// Pure diagram transitions. Pages say "show this scene" and whether the
// change is a cut or a tween. They do not interpolate boxes or cameras.
import {
  annotationBounds,
  type Box,
  computePortPositions,
  nearestPortSpot,
  DEFAULT_FONT_SIZE,
  type FontSize,
  type Point,
  type TextAlign,
  unionBox,
} from "./geometry";
import { TRANSITION_MS_DEFAULT } from "../../../../../transitionSetting";
import { clampFitZoom, clampZoom } from "../../../../../zoom";
import type {
  DiagramEdge,
  DiagramLine,
  DiagramNode,
  DiagramNote,
  DiagramScene,
  EdgeCaption,
} from "./scene";

// The tween length when a caller passes none: the Settings default.
export const TRANSITION_MS = TRANSITION_MS_DEFAULT;
// Fraction of the viewport a fitted diagram fills. The single source of truth
// for every zoom-to-fill / fit-on-switch path (modeling, explore, inventory).
export const FIT_FRACTION = 0.9;

export interface Camera {
  x: number;
  y: number;
  zoom: number;
}

export interface Tween {
  fromScene: DiagramScene;
  toScene: DiagramScene;
  fromCamera: Camera;
  toCamera: Camera;
  moveCamera: boolean;
  /** Both ends show the same view, so its unchanged notes stay put. */
  sameView: boolean;
  startedAt: number;
  duration: number;
}

export function emptyScene(): DiagramScene {
  return { nodes: [], edges: [], notes: [], overlays: [] };
}

export function prefersReducedMotion(): boolean {
  if (typeof matchMedia !== "function") return false;
  return matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// Cubic ease-in-out: accelerates from rest over the first half and settles
// to rest over the second, so neither the start nor the end of a transition
// is abrupt.
export function easeInOutCubic(t: number): number {
  const clamped = Math.min(1, Math.max(0, t));
  return clamped < 0.5 ? 4 * clamped ** 3 : 1 - (-2 * clamped + 2) ** 3 / 2;
}

function lerp(from: number, to: number, t: number): number {
  return from + (to - from) * t;
}

function lerpPoint(from: Point, to: Point, t: number): Point {
  return { x: lerp(from.x, to.x, t), y: lerp(from.y, to.y, t) };
}

function lerpBox(from: Box, to: Box, t: number): Box {
  return {
    x: lerp(from.x, to.x, t),
    y: lerp(from.y, to.y, t),
    width: lerp(from.width, to.width, t),
    height: lerp(from.height, to.height, t),
  };
}

// x/y is the viewport's top-left corner in diagram units, so the centre on
// screen is x + width / zoom / 2. Lerping zoom and x/y independently bends the
// centre's path (a pure zoom with a fixed centre would first drift the corner
// up-left). Lerping the visible size (1 / zoom) keeps the centre on a straight
// line between the two cameras' centres, for any viewport size.
export function blendCamera(from: Camera, to: Camera, t: number): Camera {
  return {
    x: lerp(from.x, to.x, t),
    y: lerp(from.y, to.y, t),
    zoom: 1 / lerp(1 / from.zoom, 1 / to.zoom, t),
  };
}

export function fitCamera(
  bounds: Box,
  viewport: { width: number; height: number },
  fraction = FIT_FRACTION,
): Camera {
  const zoom = clampFitZoom(
    Math.min(
      (viewport.width * fraction) / Math.max(bounds.width, 1),
      (viewport.height * fraction) / Math.max(bounds.height, 1),
    ),
  );
  return {
    zoom,
    x: bounds.x + bounds.width / 2 - viewport.width / zoom / 2,
    y: bounds.y + bounds.height / 2 - viewport.height / zoom / 2,
  };
}

/** A rectangle of the viewport, in screen pixels. */
export interface ScreenRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** A panel floating over a corner of the viewport, in screen pixels. */
export interface Covered {
  width: number;
  height: number;
  /** Over the bottom-left corner rather than the top-left one. */
  bottom?: boolean;
}

/**
 * The part of the viewport to frame `bounds` in when a panel floats over its
 * top-left corner (`covered`, in screen pixels; its bottom-left corner with
 * `covered.bottom`): the strip beside the panel or the one below (above) it,
 * whichever shows `bounds` larger. The whole viewport
 * when nothing is covered or neither strip has room.
 */
export function openRegion(
  viewport: { width: number; height: number },
  covered: Covered | null | undefined,
  bounds: Box | null,
): ScreenRect {
  const full = { left: 0, top: 0, ...viewport };
  if (!covered || covered.width <= 0 || covered.height <= 0 || !bounds) {
    return full;
  }
  const beside = {
    left: covered.width,
    top: 0,
    width: viewport.width - covered.width,
    height: viewport.height,
  };
  const below = {
    left: 0,
    top: covered.bottom ? 0 : covered.height,
    width: viewport.width,
    height: viewport.height - covered.height,
  };
  const scale = (r: ScreenRect): number =>
    r.width <= 0 || r.height <= 0
      ? 0
      : Math.min(
          r.width / Math.max(bounds.width, 1),
          r.height / Math.max(bounds.height, 1),
        );
  const best = scale(beside) >= scale(below) ? beside : below;
  return scale(best) > 0 ? best : full;
}

/** {@link fitCamera} framing `bounds` inside `region` of the viewport. */
export function fitCameraIn(bounds: Box, region: ScreenRect): Camera {
  const fit = fitCamera(bounds, region);
  return {
    ...fit,
    x: fit.x - region.left / fit.zoom,
    y: fit.y - region.top / fit.zoom,
  };
}

/**
 * How much smaller than its focus a whole view may come out and still be
 * framed whole: a focus that the whole view shows nearly as large is
 * framed with all of its surroundings rather than cut out of them.
 */
export const WHOLE_VIEW_ZOOM_RATIO = 0.7;

/**
 * The camera for a view that points at `focus` (Flow playback): the whole
 * view (`whole`) when it shows the focus at least WHOLE_VIEW_ZOOM_RATIO as
 * large, else the focus alone. Each is framed where `covered` (a panel over
 * the viewport's top-left corner) leaves the most room for it. `factor`
 * (a Flow step's zoom) then zooms that framing about its centre.
 */
export function fitFocus(
  focus: Box,
  whole: Box | null,
  viewport: { width: number; height: number },
  covered?: Covered | null,
  factor = 1,
): Camera {
  const frame = (box: Box) => ({
    box,
    camera: fitCameraIn(box, openRegion(viewport, covered, box)),
  });
  const near = frame(focus);
  const wide = whole ? frame(whole) : null;
  const chosen =
    wide && wide.camera.zoom >= near.camera.zoom * WHOLE_VIEW_ZOOM_RATIO
      ? wide
      : near;
  return zoomAbout(chosen.camera, factor, {
    x: chosen.box.x + chosen.box.width / 2,
    y: chosen.box.y + chosen.box.height / 2,
  });
}

/**
 * `camera` zoomed by `factor` (within the camera's limits), keeping the
 * world `point` where it is on screen.
 */
export function zoomAbout(
  camera: Camera,
  factor: number,
  point: { x: number; y: number },
): Camera {
  if (factor === 1) return camera;
  const zoom = clampZoom(camera.zoom * factor);
  const screenX = (point.x - camera.x) * camera.zoom;
  const screenY = (point.y - camera.y) * camera.zoom;
  return { zoom, x: point.x - screenX / zoom, y: point.y - screenY / zoom };
}

export function sceneBounds(scene: DiagramScene): Box | null {
  const boxes = [
    ...scene.nodes.map((node) => node.box),
    ...scene.notes.map((note) => annotationBounds(note)),
  ];
  if (boxes.length === 0) return null;
  return unionBox(boxes);
}

function restingNode(
  node: DiagramNode,
  box: DiagramNode["box"],
  opacity: number,
  ports: DiagramNode["ports"],
): DiagramNode {
  return {
    ...node,
    box,
    opacity,
    selected: false,
    spotlight: false,
    dimmed: false,
    reparentTarget: false,
    ports,
    handles: "none",
    // A retargeted tween starts from a blended frame; its slide is over.
    labelTween: undefined,
  };
}

// Edges a resting scene actually puts on screen: both endpoints placed, or
// on pins. Read-only scenes list every logical edge and leave this filter to
// the canvas, so matching their raw lists by id treated an edge whose node
// leaves (or arrives) as staying: solid while the node faded, then cut at
// t = 1.
function drawnEdges(scene: DiagramScene): DiagramEdge[] {
  const placed = new Set(scene.nodes.map((node) => node.index));
  return scene.edges.filter(
    (edge) => edge.pins ?? (placed.has(edge.from) && placed.has(edge.to)),
  );
}

// The selection is chrome like any other. Not on pins: one hop of a
// breakdown is always selected, and what is around it is coloured to match.
function movingEdge(edge: DiagramEdge): DiagramEdge {
  return edge.pins ? edge : { ...edge, selected: false, realizing: false };
}

// Leaving entities fade out over the first 40% of the transition's time
// and arriving ones fade in over the last 40%; between the two only the
// entities present in both scenes are visible.
export const FADE_WINDOW = 0.4;

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function fadeOutAt(raw: number, fraction = FADE_WINDOW): number {
  return 1 - clamp01(raw / fraction);
}

export function fadeInAt(raw: number, fraction = FADE_WINDOW): number {
  return clamp01((raw - (1 - fraction)) / fraction);
}

// Everything about a from → to blend that does not depend on the tween's
// progress: which entities match by id, which leave or arrive, the resolved
// port spots at both ends, and the parents-first paint order. A tween asks
// for ~60 frames between the same two scenes, so this is computed once per
// scene pair (see `planFor`) and each frame only interpolates numbers.
type Port = DiagramNode["ports"][number];

type PortPlan =
  | {
      /** On screen at both ends: travels the outline. */
      kind: "slide";
      /** The target port; everything but the spot comes from it. */
      original: Port;
      /** Node-local position at the from and to ends. */
      from: { x: number; y: number };
      to: { x: number; y: number };
      /** Opacity a retargeted tween's blended port started at. */
      fromOpacity: number | undefined;
    }
  | {
      /** Off screen in the old view: sits at its target spot. */
      kind: "arrive";
      port: Port;
    }
  | {
      /** Off screen in the new view: stays where it was. */
      kind: "leave";
      port: Port;
      fromOpacity: number;
    };

type NodePlan =
  | {
      kind: "match";
      from: DiagramNode;
      to: DiagramNode;
      fromOpacity: number;
      ports: PortPlan[];
      labelFrom:
        { align: TextAlign; fontSize: FontSize | undefined } | undefined;
    }
  | { kind: "leave"; base: DiagramNode; fromOpacity: number }
  | { kind: "arrive"; base: DiagramNode };

/** What becomes of an edge, a line or a note. */
type ItemPlan<T> =
  | { kind: "match"; from: T; base: T; fromOpacity: number }
  | { kind: "leave"; base: T; fromOpacity: number }
  | { kind: "arrive"; base: T };

interface BlendPlan {
  sameView: boolean;
  /** Already in parents-first paint order. */
  nodes: NodePlan[];
  lines: ItemPlan<DiagramLine>[];
  edges: ItemPlan<DiagramEdge>[];
  notes: ItemPlan<DiagramNote>[];
}

// Port labels each node index draws in a scene: marked shown, or named by a
// drawn edge. A node lists every port of its component, drawn or not, so
// being listed says nothing about being on screen.
function drawnPortLabels(
  scene: DiagramScene,
  edges: readonly DiagramEdge[],
): Map<number, Set<string>> {
  const out = new Map<number, Set<string>>();
  const add = (index: number, label: string | undefined) => {
    if (label === undefined) return;
    const set = out.get(index);
    if (set) set.add(label);
    else out.set(index, new Set([label]));
  };
  for (const node of scene.nodes) {
    for (const port of node.ports) {
      if (port.visible === true) add(node.index, port.label);
    }
  }
  for (const edge of edges) {
    add(edge.from, edge.fromPort);
    add(edge.to, edge.toPort);
  }
  return out;
}

const NO_LABELS: ReadonlySet<string> = new Set();

// Port spots of a node present in both scenes slide along the outline
// instead of jumping, when the port is on screen at both ends. Both sides
// are first resolved to node-local x/y (explicit spots win, otherwise the
// role default from `computePortPositions`); each frame lerps those and
// re-projects onto the in-between box with `nearestPortSpot` — so same-side
// drags, undo-to-default, and even side changes all travel the perimeter.
// A port only the new view draws (hidden or not listed before) arrives: it is
// pinned to its target spot and, when shown, fades in with the arriving
// entities. One only the old view draws (hidden or not listed now) stays
// pinned where it was and fades out. Sliding those from (or to) their
// invisible role default made a newly shown port glide in from the bottom edge.
function planPorts(
  fromBox: Box,
  from: DiagramNode["ports"],
  fromDrawn: ReadonlySet<string>,
  toBox: Box,
  to: DiagramNode["ports"],
  toDrawn: ReadonlySet<string>,
): PortPlan[] {
  const fromAt = new Map(
    computePortPositions(fromBox.width, fromBox.height, from).map((port) => [
      port.label,
      port,
    ]),
  );
  const toAt = new Map(
    computePortPositions(toBox.width, toBox.height, to).map((port) => [
      port.label,
      port,
    ]),
  );
  const fromOriginal = new Map(from.map((port) => [port.label, port]));
  const toOriginal = new Map(to.map((port) => [port.label, port]));
  const out: PortPlan[] = [];
  const leave = (port: Port, before: Port, { x, y }: Point) =>
    out.push({
      kind: "leave",
      port: {
        ...port,
        spot:
          before.spot ?? nearestPortSpot(fromBox.width, fromBox.height, x, y),
        ...(before.visible === true ? { visible: true } : {}),
      },
      fromOpacity: before.opacity ?? 1,
    });
  for (const [label, toPort] of toAt) {
    const original = toOriginal.get(label);
    if (original === undefined) continue;
    const fromPort = fromAt.get(label);
    const before = fromOriginal.get(label);
    const wasDrawn = fromDrawn.has(label);
    const isDrawn = toDrawn.has(label);
    // Off screen at both ends, a slide is invisible; keep it so the port
    // is already in place if the tween is retargeted.
    if (fromPort !== undefined && wasDrawn === isDrawn) {
      out.push({
        kind: "slide",
        original,
        from: fromPort,
        to: toPort,
        fromOpacity: before?.opacity,
      });
    } else if (fromPort !== undefined && before !== undefined && wasDrawn) {
      leave(original, before, fromPort);
    } else {
      out.push({
        kind: "arrive",
        port: {
          ...original,
          spot:
            original.spot ??
            nearestPortSpot(toBox.width, toBox.height, toPort.x, toPort.y),
        },
      });
    }
  }
  for (const [label, fromPort] of fromAt) {
    const before = fromOriginal.get(label);
    if (before !== undefined && !toAt.has(label) && fromDrawn.has(label)) {
      leave(before, before, fromPort);
    }
  }
  return out;
}

// `opacity` only matters for shown ports: one drawn because of an edge
// already rides that edge's fade on the canvas.
function blendPorts(
  plans: readonly PortPlan[],
  box: Box,
  t: number,
  raw: number,
): DiagramNode["ports"] {
  return plans.map((plan) => {
    switch (plan.kind) {
      case "arrive":
        return plan.port.visible === true
          ? { ...plan.port, opacity: fadeInAt(raw) }
          : plan.port;
      case "leave":
        return plan.port.visible === true
          ? { ...plan.port, opacity: plan.fromOpacity * fadeOutAt(raw) }
          : plan.port;
      case "slide": {
        const { original, from, to, fromOpacity } = plan;
        // Keeping `visible` (and the rest of the target port) matters: a
        // shown port rides only its node's fade, so dropping it made labels
        // fade out with the leaving edges and pop back in at t = 1.
        return {
          ...original,
          spot: nearestPortSpot(
            box.width,
            box.height,
            lerp(from.x, to.x, t),
            lerp(from.y, to.y, t),
          ),
          ...(fromOpacity !== undefined
            ? { opacity: lerp(fromOpacity, 1, t) }
            : {}),
        };
      }
    }
  });
}

// Words cannot turn into other words on the way: a caption that changes fades
// out like something that leaves, and the next one in like something new.
function blendCaption(
  from: EdgeCaption | undefined,
  to: EdgeCaption | undefined,
  t: number,
  raw: number,
): EdgeCaption | undefined {
  if (
    from?.beside === to?.beside &&
    JSON.stringify(from?.parts) === JSON.stringify(to?.parts)
  ) {
    return from?.opacity !== undefined && to
      ? { ...to, opacity: lerp(from.opacity, 1, t) }
      : to;
  }
  const left = fadeOutAt(raw);
  if (from && left > 0) {
    return { ...from, opacity: (from.opacity ?? 1) * left };
  }
  return to && { ...to, opacity: fadeInAt(raw) };
}

// Pools target items by id, in order, so each source item takes the first
// target with its id that is still free: a one-pass version of a linear
// find-and-remove per item.
function poolById<T extends { id: string }>(
  items: readonly T[],
): Map<string, T[]> {
  const pool = new Map<string, T[]>();
  for (const item of items) {
    const list = pool.get(item.id);
    if (list) list.push(item);
    else pool.set(item.id, [item]);
  }
  return pool;
}

// Notes have no stable id: scenes key them by index (`note-0`), which names
// an unrelated note in another view and shifts when one is deleted. So only
// notes of the same view are matched, by content: one with the same text,
// place and size stays solid. Every other note fades out or in, under a
// prefixed id so that two notes never share a Svelte key.
function planNotes(
  from: readonly DiagramNote[],
  to: readonly DiagramNote[],
  sameView: boolean,
): ItemPlan<DiagramNote>[] {
  const matches = new Map<DiagramNote, DiagramNote>();
  if (sameView) {
    const free = new Set(from);
    for (const note of to) {
      let best: DiagramNote | undefined;
      for (const candidate of free) {
        if (
          candidate.text === note.text &&
          candidate.x === note.x &&
          candidate.y === note.y &&
          candidate.scale === note.scale &&
          // A retargeted tween can start from two copies of a note, one
          // leaving and one arriving: go on from the more visible one.
          (best === undefined || (candidate.opacity ?? 1) > (best.opacity ?? 1))
        ) {
          best = candidate;
        }
      }
      if (best === undefined) continue;
      free.delete(best);
      matches.set(note, best);
    }
  }
  const matched = new Set(matches.values());
  return [
    ...from
      .filter((note) => !matched.has(note))
      .map((note): ItemPlan<DiagramNote> => ({
        kind: "leave",
        base: { ...note, id: `out:${note.id}`, selected: false },
        fromOpacity: note.opacity ?? 1,
      })),
    ...to.map((note): ItemPlan<DiagramNote> => {
      const match = matches.get(note);
      return match
        ? {
            kind: "match",
            from: match,
            base: note,
            fromOpacity: match.opacity ?? 1,
          }
        : {
            kind: "arrive",
            base: { ...note, id: `in:${note.id}`, selected: false },
          };
    }),
  ];
}

// Lines are matched by id. They keep the order of the new scene, which draws
// some over others where they share a stretch.
function planLines(
  from: readonly DiagramLine[] = [],
  to: readonly DiagramLine[] = [],
): ItemPlan<DiagramLine>[] {
  const leaving = new Map(from.map((line) => [line.id, line]));
  const staying = to.map((line): ItemPlan<DiagramLine> => {
    const match = leaving.get(line.id);
    leaving.delete(line.id);
    return match
      ? {
          kind: "match",
          from: match,
          base: line,
          fromOpacity: match.opacity ?? 1,
        }
      : { kind: "arrive", base: line };
  });
  return [
    ...[...leaving.values()].map((line): ItemPlan<DiagramLine> => ({
      kind: "leave",
      base: line,
      fromOpacity: line.opacity ?? 1,
    })),
    ...staying,
  ];
}

function buildPlan(
  from: DiagramScene,
  to: DiagramScene,
  sameView: boolean,
): BlendPlan {
  const drawnFrom = drawnEdges(from);
  const drawnTo = drawnEdges(to);
  const fromPorts = drawnPortLabels(from, drawnFrom);
  const toPorts = drawnPortLabels(to, drawnTo);
  const incoming = poolById(to.nodes);
  const matched = new Set<DiagramNode>();
  // Each plan with the node whose index/parentIndex it paints with.
  const nodes: { plan: NodePlan; node: DiagramNode }[] = [];
  for (const node of from.nodes) {
    const match = incoming.get(node.id)?.shift();
    if (match) {
      matched.add(match);
      nodes.push({
        node: match,
        plan: {
          kind: "match",
          from: node,
          to: match,
          fromOpacity: node.opacity ?? 1,
          ports: planPorts(
            node.box,
            node.ports,
            fromPorts.get(node.index) ?? NO_LABELS,
            match.box,
            match.ports,
            toPorts.get(match.index) ?? NO_LABELS,
          ),
          labelFrom:
            node.box.textAlign !== match.box.textAlign ||
            (node.box.fontSize ?? DEFAULT_FONT_SIZE) !==
              (match.box.fontSize ?? DEFAULT_FONT_SIZE)
              ? { align: node.box.textAlign, fontSize: node.box.fontSize }
              : undefined,
        },
      });
    } else {
      nodes.push({
        node,
        plan: {
          kind: "leave",
          base: restingNode(node, node.box, node.opacity ?? 1, node.ports),
          fromOpacity: node.opacity ?? 1,
        },
      });
    }
  }
  for (const node of to.nodes) {
    if (matched.has(node)) continue;
    nodes.push({
      node,
      plan: {
        kind: "arrive",
        base: restingNode(node, node.box, 0, node.ports),
      },
    });
  }

  const incomingEdges = poolById(drawnTo);
  const matchedEdges = new Set<DiagramEdge>();
  const edges: ItemPlan<DiagramEdge>[] = [];
  for (const edge of drawnFrom) {
    const match = incomingEdges.get(edge.id)?.shift();
    if (match) {
      matchedEdges.add(match);
      edges.push({
        kind: "match",
        from: edge,
        base: movingEdge(match),
        fromOpacity: edge.opacity ?? 1,
      });
    } else {
      edges.push({
        kind: "leave",
        base: movingEdge(edge),
        fromOpacity: edge.opacity ?? 1,
      });
    }
  }
  for (const edge of drawnTo) {
    if (matchedEdges.has(edge)) continue;
    edges.push({ kind: "arrive", base: movingEdge(edge) });
  }

  return {
    sameView,
    nodes: parentsFirst(nodes).map((entry) => entry.plan),
    lines: planLines(from.lines, to.lines),
    edges,
    notes: planNotes(from.notes, to.notes, sameView),
  };
}

// Plans are cached per (from, to) pair. Scenes are immutable snapshots, so
// object identity is a safe key, and weak keys let finished tweens go.
const plans = new WeakMap<DiagramScene, WeakMap<DiagramScene, BlendPlan>>();

function planFor(
  from: DiagramScene,
  to: DiagramScene,
  sameView: boolean,
): BlendPlan {
  let byTarget = plans.get(from);
  if (!byTarget) {
    byTarget = new WeakMap();
    plans.set(from, byTarget);
  }
  let plan = byTarget.get(to);
  if (plan?.sameView !== sameView) {
    plan = buildPlan(from, to, sameView);
    byTarget.set(to, plan);
  }
  return plan;
}

// `t` is the eased progress that drives geometry. `raw` is the linear time
// fraction that drives the fade windows, so they span true fractions of the duration
// rather than fractions of the eased curve. `sameView` says both scenes show
// the same view, so notes that did not change stay solid.
export function blendScenes(
  from: DiagramScene,
  to: DiagramScene,
  t: number,
  raw: number = t,
  sameView = false,
): DiagramScene {
  if (t <= 0) return from;
  if (t >= 1) return to;
  const out = fadeOutAt(raw);
  const arriving = fadeInAt(raw);
  const plan = planFor(from, to, sameView);

  const nodes = plan.nodes.map((entry): DiagramNode => {
    switch (entry.kind) {
      case "match": {
        const { from: node, to: match } = entry;
        const box = {
          ...lerpBox(node.box, match.box, t),
          textAlign: match.box.textAlign,
          fontSize: match.box.fontSize,
        };
        // A retargeted tween starts from a blended frame: carry its opacity.
        const blended = restingNode(
          match,
          box,
          lerp(entry.fromOpacity, 1, t),
          blendPorts(entry.ports, box, t, raw),
        );
        if (entry.labelFrom !== undefined) {
          blended.labelTween = {
            from: entry.labelFrom.align,
            ...(entry.labelFrom.fontSize !== undefined
              ? { fromFontSize: entry.labelFrom.fontSize }
              : {}),
            t,
          };
        }
        return blended;
      }
      case "leave":
        return { ...entry.base, opacity: entry.fromOpacity * out };
      case "arrive":
        return { ...entry.base, opacity: arriving };
    }
  });

  // `moved` is what else changes on an item that both scenes have.
  const blendItem =
    <T>(moved?: (from: T, to: T) => Partial<T>) =>
    (entry: ItemPlan<T>): T & { opacity: number } => {
      switch (entry.kind) {
        case "match":
          return {
            ...entry.base,
            ...moved?.(entry.from, entry.base),
            opacity: lerp(entry.fromOpacity, 1, t),
          };
        case "leave":
          return { ...entry.base, opacity: entry.fromOpacity * out };
        case "arrive":
          return { ...entry.base, opacity: arriving };
      }
    };
  const lines = plan.lines.map(
    blendItem<DiagramLine>((before, after) => ({
      points: after.points.map((point, i) =>
        lerpPoint(before.points[i] ?? point, point, t),
      ),
    })),
  );
  const edges = plan.edges.map(
    blendItem<DiagramEdge>((before, after) =>
      before.pins && after.pins
        ? {
            pins: {
              a: lerpPoint(before.pins.a, after.pins.a, t),
              b: lerpPoint(before.pins.b, after.pins.b, t),
            },
            caption: blendCaption(before.caption, after.caption, t, raw),
          }
        : {},
    ),
  );
  const notes = plan.notes.map(blendItem<DiagramNote>());

  return { nodes, lines, edges, notes, overlays: [] };
}

// Nodes paint in array order and their bodies are opaque, so a container
// that only exists in the target scene (appended last above) would cover
// its own children while it fades in, then snap behind them at t = 1.
// Re-sort parents-first like `computeRenderOrder`; the sort is stable, so
// siblings keep their order. Depth only follows parents present in the
// blend, and the hop limit guards against a cycle when outgoing nodes
// carry indexes from the previous model.
function parentsFirst<T extends { node: DiagramNode }>(
  entries: readonly T[],
): T[] {
  const nodes = entries.map((entry) => entry.node);
  const parentOf = new Map(nodes.map((node) => [node.index, node.parentIndex]));
  const depth = (node: DiagramNode): number => {
    let hops = 0;
    let current = node.parentIndex;
    while (
      current !== undefined &&
      parentOf.has(current) &&
      hops < nodes.length
    ) {
      hops += 1;
      current = parentOf.get(current);
    }
    return hops;
  };
  const depths = new Map(entries.map((entry) => [entry, depth(entry.node)]));
  return [...entries].sort(
    (a, b) => (depths.get(a) ?? 0) - (depths.get(b) ?? 0),
  );
}

export function frameAt(
  tween: Tween,
  now: number,
): { scene: DiagramScene; camera: Camera; done: boolean } {
  const raw = (now - tween.startedAt) / tween.duration;
  if (raw >= 1) {
    return {
      scene: tween.toScene,
      camera: tween.moveCamera ? tween.toCamera : tween.fromCamera,
      done: true,
    };
  }
  const t = easeInOutCubic(Math.max(0, raw));
  return {
    scene: blendScenes(
      tween.fromScene,
      tween.toScene,
      t,
      Math.max(0, raw),
      tween.sameView,
    ),
    camera: tween.moveCamera
      ? blendCamera(tween.fromCamera, tween.toCamera, t)
      : tween.fromCamera,
    done: false,
  };
}

export function advance(
  displayed: { scene: DiagramScene; camera: Camera },
  desired: { scene: DiagramScene; camera: Camera | null },
  opts: {
    transition: boolean;
    moveCamera: boolean;
    /** The desired scene shows the view already on screen (default: no). */
    sameView?: boolean;
    reducedMotion: boolean;
    now: number;
    tween: Tween | null;
    /** Tween length in ms. Defaults to TRANSITION_MS; 0 cuts immediately. */
    durationMs?: number;
  },
): {
  scene: DiagramScene;
  camera: Camera;
  settling: boolean;
  tween: Tween | null;
} {
  const keepCamera = displayed.camera;
  const targetCamera =
    opts.moveCamera && desired.camera ? desired.camera : keepCamera;
  const durationMs = opts.durationMs ?? TRANSITION_MS;
  if (!opts.transition || opts.reducedMotion || durationMs <= 0) {
    return {
      scene: desired.scene,
      camera: targetCamera,
      settling: false,
      tween: null,
    };
  }
  const current = opts.tween ? frameAt(opts.tween, opts.now) : displayed;
  const tween: Tween = {
    fromScene: current.scene,
    toScene: desired.scene,
    fromCamera: current.camera,
    toCamera:
      opts.moveCamera && desired.camera ? desired.camera : current.camera,
    moveCamera: opts.moveCamera && desired.camera !== null,
    sameView: opts.sameView ?? false,
    startedAt: opts.now,
    duration: durationMs,
  };
  const frame = frameAt(tween, opts.now);
  return {
    scene: frame.scene,
    camera: frame.camera,
    settling: true,
    tween,
  };
}
