// Read-only Flow playback (proposal 0008, step 3): resolves one step's
// highlight references against the compiled model and the step's saved view,
// and turns the result into the scene the shared canvas draws. Pure: no
// stores, no file access, so the rules stay unit-testable and the player
// cannot write anything back to the view.
//
// Connections go through the same projection resolver as the Modeling canvas
// (`connectionProjection.ts`), so a highlight lands on exactly the route the
// editor draws: the connection itself when both ends are placed, its projected
// route between visible ancestors otherwise.
import type { ConnectionJS, ModelJS } from "rhizome";
import { componentKeyIndex } from "../../../../../modelKeys";
import { staticPortsByIndex } from "../../../../../modelView";
import {
  parse_views,
  type FlowDefinition,
  type FlowStep,
} from "../../../../../rhizome_wasm_wrapper";
import type { Source } from "../../../../../vfs/compile";
import {
  isProjectionDrawn,
  normalizeEndpointRef,
  projectedPortDots,
  resolveConnectionProjection,
  type ProjectionContext,
  type ProjectionEndpointRef,
} from "../modeling/connectionProjection";
import { type Box, unionBox } from "../modeling/geometry";
import {
  type DiagramLayout,
  mapLayoutToBoxes,
  viewsToLayout,
} from "../modeling/persistence";
import { buildReadOnlyScene, type DiagramScene } from "../modeling/scene";
import type {
  DiagramStaticAnnotation,
  DiagramStaticBox,
  DiagramStaticComponent,
  DiagramStaticPort,
} from "../modeling/types";

/** A model connection as playback needs it: its address and endpoints. */
export interface FlowConnection extends ProjectionEndpointRef {
  /** Owner path (`ConnectionJS.scope_path`): a system or component key. */
  scopePath: string;
}

/** The compiled model, flattened to what references resolve against. */
export interface FlowModel {
  components: readonly DiagramStaticComponent[];
  /** Stable component keys (`system/a/b`), index-aligned with `components`. */
  keys: readonly string[];
  connections: readonly FlowConnection[];
}

/** One saved view, as read from `views/<label>.hcl`. Never written. */
export interface FlowView {
  system: string;
  /** Placed components by arena index. */
  boxes: Record<number, DiagramStaticBox>;
  annotations: readonly DiagramStaticAnnotation[];
  /** Connection names the view hides (`connection "x" { hidden = true }`). */
  hidden: ReadonlySet<string>;
  /** Port data by arena index (labels, outline spots). */
  portsByIndex: Record<number, DiagramStaticPort[]>;
  /** Saved outline spots by component key, for projected ports. */
  portSpots?: Record<string, Record<string, DiagramStaticPort["spot"]>>;
}

/** The compiled model as playback reads it. */
export function flowModelOf(model: ModelJS | undefined): FlowModel {
  if (model === undefined) return { components: [], keys: [], connections: [] };
  return {
    components: model.components(),
    keys: model.component_keys(),
    connections: model.connections().map((conn: ConnectionJS) => ({
      ...normalizeEndpointRef(
        conn as unknown as Parameters<typeof normalizeEndpointRef>[0],
      ),
      scopePath: conn.scope_path,
    })),
  };
}

/**
 * Saved views by label, parsed from the in-memory project sources: no file
 * reads, so the views are the ones the model was compiled from (a pinned
 * revision included). A malformed view is left out.
 */
export function viewLayoutsOf(
  sources: readonly Source[],
): Map<string, DiagramLayout> {
  const out = new Map<string, DiagramLayout>();
  for (const source of sources) {
    if (!source.filename.startsWith("views/")) continue;
    try {
      const views = parse_views(source.content);
      const label = views[0]?.label;
      if (label !== undefined) out.set(label, viewsToLayout(views));
    } catch {
      // Steps on it show the missing-view placeholder.
    }
  }
  return out;
}

/** One saved view, resolved onto the compiled model. */
export function flowViewOf(
  layout: DiagramLayout,
  model: ModelJS | undefined,
): FlowView {
  const keys = model?.component_keys() ?? [];
  const portsByIndex: FlowView["portsByIndex"] = {};
  for (const [i, ports] of staticPortsByIndex(
    model,
    keys,
    layout.ports,
    layout.visiblePorts,
  )) {
    portsByIndex[i] = ports;
  }
  return {
    system: layout.system ?? "",
    boxes: mapLayoutToBoxes(layout.checked, componentKeyIndex(model)),
    annotations: layout.annotations ?? [],
    hidden: new Set(
      Object.entries(layout.connections ?? {})
        .filter(([, conn]) => conn.hidden === true)
        .map(([label]) => label),
    ),
    portsByIndex,
    portSpots: layout.ports ?? {},
  };
}

/**
 * - `visible`: drawn in the view.
 * - `hidden`: in the view's system, but the view does not place it.
 * - `missing`: names nothing in the view's system.
 */
export type InstanceStatus = "visible" | "hidden" | "missing";

/**
 * - `direct` / `projected`: drawn, as in `connectionProjection.ts`.
 * - `hidden`: the view hides the connection by name.
 * - `omitted`: no route can be drawn (unplaced ends, projected self-edge).
 * - `missing`: names no connection in the view's system.
 */
export type ConnectionStatus =
  "direct" | "projected" | "hidden" | "omitted" | "missing";

export interface ResolvedInstance {
  kind: "instance";
  ref: string;
  status: InstanceStatus;
  index?: number | undefined;
}

export interface ResolvedConnection {
  kind: "connection";
  ref: string;
  status: ConnectionStatus;
}

export interface ResolvedStep {
  instances: ResolvedInstance[];
  connections: ResolvedConnection[];
}

/** Whether a resolved target is drawn somewhere on the canvas. */
export function isTargetShown(
  target: ResolvedInstance | ResolvedConnection,
): boolean {
  return (
    target.status === "visible" ||
    target.status === "direct" ||
    target.status === "projected"
  );
}

/** Why a target is not drawn, in the reader's words. */
export function missingReason(
  target: ResolvedInstance | ResolvedConnection,
): string {
  switch (target.status) {
    case "hidden":
      return target.kind === "instance"
        ? "is not placed in this view"
        : "is hidden in this view";
    case "omitted":
      return "has no route in this view";
    case "missing":
      return "does not exist in this view's system";
    case "visible":
    case "direct":
    case "projected":
      return "is shown";
  }
}

/** The step's targets that the view cannot show, for the reader's notice. */
export function missingTargets(
  resolved: ResolvedStep,
): (ResolvedInstance | ResolvedConnection)[] {
  return [...resolved.instances, ...resolved.connections].filter(
    (target) => !isTargetShown(target),
  );
}

/** Address of a connection as Flow highlights write it: owner + label. */
export function connectionRef(conn: FlowConnection): string {
  return `${conn.scopePath}/${conn.label}`;
}

function inSystemOf(model: FlowModel, system: string) {
  const prefix = `${system}/`;
  return (index: number): boolean =>
    model.keys[index]?.startsWith(prefix) === true;
}

function projectionContext(
  model: FlowModel,
  view: FlowView,
): ProjectionContext {
  const placed = new Set(
    Object.keys(view.boxes)
      .map(Number)
      .filter((index) => model.components[index] !== undefined),
  );
  return {
    placed,
    inSystem: inSystemOf(model, view.system),
    parentOf: (index) => model.components[index]?.parent_component_index,
    labelOf: (index) => model.components[index]?.label ?? `#${String(index)}`,
    isHidden: (label) => view.hidden.has(label),
  };
}

function belongsTo(ref: string, system: string): boolean {
  return ref.startsWith(`${system}/`);
}

/** Resolves a step's highlight references against the model and view. */
export function resolveStep(
  step: FlowStep,
  model: FlowModel,
  view: FlowView,
): ResolvedStep {
  const context = projectionContext(model, view);
  const indexByKey = new Map<string, number>();
  model.keys.forEach((key, index) => indexByKey.set(key, index));

  const instances = (step.highlight?.instances ?? []).map(
    (ref): ResolvedInstance => {
      const index = indexByKey.get(ref);
      if (index === undefined || !belongsTo(ref, view.system)) {
        return { kind: "instance", ref, status: "missing" };
      }
      return {
        kind: "instance",
        ref,
        index,
        status: context.placed.has(index) ? "visible" : "hidden",
      };
    },
  );

  const connections = (step.highlight?.connections ?? []).map(
    (ref): ResolvedConnection => {
      const conn = belongsTo(ref, view.system)
        ? model.connections.find((c) => connectionRef(c) === ref)
        : undefined;
      const kind = "connection";
      if (conn === undefined) return { kind, ref, status: "missing" };
      const projection = resolveConnectionProjection(conn, context);
      if (projection.kind === "omitted")
        return { kind, ref, status: "omitted" };
      if (projection.hidden) return { kind, ref, status: "hidden" };
      return { kind, ref, status: projection.kind };
    },
  );

  return { instances, connections };
}

export interface FlowScene {
  scene: DiagramScene;
  /** What the camera frames: the shown targets, or `null` for the whole view. */
  focus: Box | null;
  /** Each drawn edge's connection, as Flow highlights write it, by edge id.
   * The editor toggles a highlight from a click on its route. */
  edgeRefs: Map<string, string>;
}

/**
 * The scene for one step: the saved view drawn exactly as the read-only
 * viewer would (projected routes included), with the step's shown targets
 * marked: instances in a spotlight frame, connections emphasized. The rest of the
 * view is drawn as saved. The camera frames the shown targets and the ends
 * of highlighted routes; with nothing shown, the whole view.
 */
export function buildFlowScene(
  resolved: ResolvedStep,
  model: FlowModel,
  view: FlowView,
): FlowScene {
  const context = projectionContext(model, view);
  const highlighted = new Set(
    resolved.connections
      .filter((target) => isTargetShown(target))
      .map((target) => target.ref),
  );

  const refs = model.connections.filter(
    (conn) => context.inSystem(conn.from) && context.inSystem(conn.to),
  );
  const drawn = refs
    .map((conn) => ({
      conn,
      projection: resolveConnectionProjection(conn, context),
    }))
    .filter(({ projection }) => isProjectionDrawn(projection));

  // Projected ends draw on the visible ancestor under `<rel-path>/<port>`:
  // add those ports so their labels and saved spots apply, like Modeling.
  const portsByIndex: Record<number, DiagramStaticPort[]> = {
    ...view.portsByIndex,
  };
  const portsOf = (key: string) => {
    const index = model.keys.indexOf(key);
    return index === -1 ? undefined : model.components[index]?.ports;
  };
  for (const dot of projectedPortDots(
    refs.map(normalizeEndpointRef),
    context,
    (index) => model.keys[index] ?? `#${String(index)}`,
    portsOf,
  )) {
    const spot = view.portSpots?.[model.keys[dot.ancestor] ?? ""]?.[dot.label];
    const list = [...(portsByIndex[dot.ancestor] ?? [])];
    if (!list.some((port) => port.label === dot.label)) {
      list.push({
        label: dot.label,
        role: dot.role,
        ...(dot.protocol !== undefined ? { protocol: dot.protocol } : {}),
        ...(spot !== undefined ? { spot } : {}),
      });
    }
    portsByIndex[dot.ancestor] = list;
  }

  const scene = buildReadOnlyScene({
    components: [...model.components],
    connections: drawn.map(({ conn, projection }) => ({
      label: conn.label,
      from: projection.from,
      to: projection.to,
      fromPort: projection.fromPort,
      toPort: projection.toPort,
      isDelegation: conn.isDelegation,
    })),
    boxes: view.boxes,
    annotations: [...view.annotations],
    ids: model.keys,
    portsByIndex,
  });

  const selectedNodes = new Set(
    resolved.instances
      .filter((target) => target.status === "visible")
      .map((target) => target.index)
      .filter((index): index is number => index !== undefined),
  );
  // Ends of highlighted routes: kept readable, framed, never outlined.
  const ends = new Set<number>();
  const edgeRefs = new Map<string, string>();
  scene.edges.forEach((edge, i) => {
    const entry = drawn[i];
    if (entry) edgeRefs.set(edge.id, connectionRef(entry.conn));
    if (entry && highlighted.has(connectionRef(entry.conn))) {
      edge.selected = true;
      ends.add(edge.from);
      ends.add(edge.to);
    }
  });

  const targets = new Set([...selectedNodes, ...ends]);
  if (targets.size === 0) return { scene, focus: null, edgeRefs };

  for (const node of scene.nodes) {
    node.spotlight = selectedNodes.has(node.index);
  }

  const framed = scene.nodes
    .filter((node) => targets.has(node.index))
    .map((node) => node.box);
  return {
    scene,
    focus: framed.length > 0 ? withContext(unionBox(framed)) : null,
    edgeRefs,
  };
}

/**
 * Room around the framed targets, so the reader still sees where they sit
 * in the view and the step panel covers context rather than the targets.
 */
export function withContext(box: Box): Box {
  const dx = Math.max(160, box.width / 2);
  const dy = Math.max(120, box.height / 2);
  return {
    x: box.x - dx,
    y: box.y - dy,
    width: box.width + 2 * dx,
    height: box.height + 2 * dy,
  };
}

/** The step a label names, or `undefined` (deleted or never existed). */
export function stepIndexOf(
  flow: FlowDefinition,
  label: string | undefined,
): number | undefined {
  const steps = flow.steps ?? [];
  if (label === undefined || label === "")
    return steps.length > 0 ? 0 : undefined;
  const index = steps.findIndex((step) => step.label === label);
  return index === -1 ? undefined : index;
}

/** A step's or Flow's display name: `full_name`, else its label. */
export function displayName(item: {
  label: string;
  full_name?: string;
}): string {
  const name = item.full_name?.trim();
  return name !== undefined && name !== "" ? name : item.label;
}

/** Whether a key press should be left to the focused element. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  );
}
