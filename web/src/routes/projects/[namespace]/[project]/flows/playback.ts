// Read-only Flow playback (proposal 0008, step 3): resolves one step's
// highlight references against the compiled model and the step's saved view,
// and turns the result into the scene the shared canvas draws. Pure: no
// stores, no file access, so the rules stay unit-testable and the player
// cannot write anything back to the view.
//
// What the view shows comes from Rust, as everywhere else, so a highlight
// lands on exactly the route the editor draws: the connection itself when both
// ends are placed, its projected route between visible ancestors otherwise.
import type { ModelJS, Scene, ViewConnection } from "rhizome";
import {
  parse_views,
  type FlowDefinition,
  type FlowStep,
  view_connections,
  view_scene,
} from "../../../../../rhizome_wasm_wrapper";
import { isViewSource, type Source } from "../../../../../vfs/compile";
import { type Box, unionBox } from "../modeling/geometry";
import {
  type DiagramLayout,
  layoutToView,
  viewsToLayout,
} from "../modeling/persistence";
import { buildReadOnlyScene, type DiagramScene } from "../modeling/scene";

/** The compiled model, flattened to what references resolve against. */
export interface FlowModel {
  /** Stable component keys (`system/a/b`), by the component's index. */
  keys: readonly string[];
  /** Connections as Flow highlights write them (`<scope>/<label>`), by the
   * connection's index. */
  addresses: readonly string[];
}

/** One saved view, as read from `views/<label>.hcl`. Never written. */
export interface FlowView {
  system: string;
  /** What it draws. */
  scene: Scene;
  /** Every connection of its system, with how it shows. */
  connections: readonly ViewConnection[];
}

/** The compiled model as playback reads it. */
export function flowModelOf(model: ModelJS | undefined): FlowModel {
  return {
    keys: model?.component_keys() ?? [],
    addresses: model?.connection_addresses() ?? [],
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
    if (!isViewSource(source.filename)) continue;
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

/**
 * The file of the view a step names, below `views/`, wherever it is kept.
 * A view that is gone is taken to have been at the top.
 */
export function viewFileOf(sources: readonly Source[], label: string): string {
  const file = `${label}.hcl`;
  const found = sources.find(
    ({ filename }) =>
      isViewSource(filename) && filename.split("/").pop() === file,
  );
  return found ? found.filename.slice("views/".length) : file;
}

/** One saved view, resolved onto the compiled model. */
export function flowViewOf(
  layout: DiagramLayout,
  model: ModelJS | undefined,
): FlowView {
  const view = layoutToView(layout);
  return {
    system: view.system ?? "",
    scene: view_scene(model, view),
    connections: view_connections(model, view),
  };
}

/**
 * - `visible`: drawn in the view.
 * - `hidden`: in the view's system, but the view does not place it.
 * - `missing`: names nothing in the view's system.
 */
export type InstanceStatus = "visible" | "hidden" | "missing";

/**
 * - `direct` / `projected`: drawn, between the ends it names or visible
 *   ancestors of them.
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

/** Whether a component key or connection address is in `system`'s tree. */
function inSystem(ref: string, system: string): boolean {
  return ref.startsWith(`${system}/`);
}

/** Resolves a step's highlight references against the model and view. */
export function resolveStep(
  step: FlowStep,
  model: FlowModel,
  view: FlowView,
): ResolvedStep {
  const placed = new Set(view.scene.nodes.map((node) => node.id));
  const instances = (step.highlight?.instances ?? []).map(
    (ref): ResolvedInstance => ({
      kind: "instance",
      ref,
      status: !inSystem(ref, view.system)
        ? "missing"
        : placed.has(ref)
          ? "visible"
          : model.keys.includes(ref)
            ? "hidden"
            : "missing",
    }),
  );

  const connections = (step.highlight?.connections ?? []).map(
    (ref): ResolvedConnection => {
      const found = view.connections.find(
        ({ connection }) => model.addresses[connection] === ref,
      );
      const kind = "connection";
      if (found === undefined || !inSystem(ref, view.system)) {
        return { kind, ref, status: "missing" };
      }
      const { projection, hidden } = found;
      return {
        kind,
        ref,
        status: hidden && projection !== "omitted" ? "hidden" : projection,
      };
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
  const shownRefs = (targets: (ResolvedInstance | ResolvedConnection)[]) =>
    new Set(targets.filter(isTargetShown).map((target) => target.ref));
  const lit = shownRefs(resolved.instances);
  const highlighted = shownRefs(resolved.connections);

  const scene = buildReadOnlyScene(view.scene);
  // Ends of highlighted routes: kept readable, framed, never outlined.
  const ends = new Set<number>();
  const edgeRefs = new Map<string, string>();
  view.scene.edges.forEach(({ connection }, i) => {
    const edge = scene.edges[i];
    const ref = model.addresses[connection];
    if (edge === undefined || ref === undefined) return;
    edgeRefs.set(edge.id, ref);
    if (!highlighted.has(ref)) return;
    edge.selected = true;
    ends.add(edge.from);
    ends.add(edge.to);
  });

  const framed = scene.nodes
    .filter((node) => lit.has(node.id) || ends.has(node.index))
    .map((node) => node.box);
  if (framed.length === 0) return { scene, focus: null, edgeRefs };

  for (const node of scene.nodes) node.spotlight = lit.has(node.id);
  return { scene, focus: withContext(unionBox(framed)), edgeRefs };
}

/**
 * Room around the framed targets, so the reader still sees where they sit
 * in the view. The camera already keeps them clear of the step card.
 */
export function withContext(box: Box): Box {
  const dx = Math.max(64, box.width / 5);
  const dy = Math.max(48, box.height / 5);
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
  const { steps } = flow;
  if (label === undefined || label === "")
    return steps.length > 0 ? 0 : undefined;
  const index = steps.findIndex((step) => step.label === label);
  return index === -1 ? undefined : index;
}

/** A step's or Flow's display name: `full_name`, else its label. */
export function displayName(item: {
  label: string;
  full_name: string;
}): string {
  return item.full_name.trim() || item.label;
}
