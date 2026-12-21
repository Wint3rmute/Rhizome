import {
  apply_model_op as wasm_apply_model_op,
  apply_renames_to_flows as wasm_apply_renames_to_flows,
  apply_renames_to_views as wasm_apply_renames_to_views,
  flow_steps_using as wasm_flow_steps_using,
  format_flow as wasm_format_flow,
  CompileResultJS,
  get_empty_project as wasm_get_empty_project,
  get_example_projects as wasm_get_example_projects,
  type ModelJS,
  parse_flow as wasm_parse_flow,
  parse_views as wasm_parse_views,
  rename_view_in_flows as wasm_rename_view_in_flows,
  serialize_model as wasm_serialize_model,
  serialize_views as wasm_serialize_views,
} from "rhizome";
import type { ModelAction } from "./actionLog";

export interface NodeLayout {
  component: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  text_align?: string;
  /** Label size: "small", "medium" (default), "large" or "xl". */
  font_size?: string;
  /** Per-view port presentation: an outline spot (`side` + `offset`; absent
   * side means the role default applies) and/or `visible`, which shows the
   * port even when no drawn connection names it. */
  ports?: {
    port: string;
    side?: string | null;
    offset?: number;
    visible?: boolean;
  }[];
}

export interface ConnectionLayout {
  connection: string;
  hidden?: boolean;
}

export interface Annotation {
  text: string;
  x: number;
  y: number;
  /** Font size multiplier; 1 = 100% (default). */
  scale?: number;
}

export interface ViewFilterDefinition {
  include_tags?: string[];
  exclude_tags?: string[];
  max_level?: number;
  components?: string[];
  show_messages?: boolean;
}

export interface ViewDefinition {
  label: string;
  full_name?: string;
  tags?: string[];
  system: string;
  filter?: ViewFilterDefinition;
  nodes?: NodeLayout[];
  connections?: ConnectionLayout[];
  annotations?: Annotation[];
}

export interface FlowHighlight {
  instances?: string[];
  connections?: string[];
}

export interface FlowStep {
  label: string;
  full_name?: string;
  view?: string;
  description?: string;
  /** Camera zoom on the step's fit-to-screen framing, 0.5 to 10; absent is 1. */
  zoom?: number;
  highlight?: FlowHighlight;
}

export interface FlowDefinition {
  /** The Flow's id: its file name without `.hcl`. Never written to the file. */
  label: string;
  /** The Flow's title, shown in the UI. */
  full_name?: string;
  description?: string;
  steps?: FlowStep[];
}

/**
 * A project-wide preset describing how much detail a project is specified at
 * (see `SPEC/warning-levels.md`). It gates which *warnings* the compiler
 * reports — errors are never gated — and every level reports at least as much
 * as the less detailed ones (`business` < `architectural` < `component`).
 *
 * The strings are exactly what `rhizome_core::WarningLevel::from_str` accepts
 * (it is case-insensitive, but the UI only ever produces these three).
 */
export type WarningLevel = "business" | "architectural" | "component";

/** Every warning level, ordered from least to most detailed. */
export const WARNING_LEVELS: readonly WarningLevel[] = [
  "business",
  "architectural",
  "component",
];

/** The most detailed level — reports every warning (the compiler default). */
export const DEFAULT_WARNING_LEVEL: WarningLevel = "component";

export function compile_system(
  sources: { filename: string; content: string }[],
  warning_level: WarningLevel = DEFAULT_WARNING_LEVEL,
): CompileResultJS {
  return CompileResultJS.compile_with_warning_level(sources, warning_level);
}

export function serialize_model(model: ModelJS): string {
  return wasm_serialize_model(model);
}

export interface MutationDiagnostic {
  code: string;
  message: string;
  file: string | null;
  line: number | null;
}

/** Something outside the model file that a rename changed (`rename_*` ops):
 * view files key their blocks by labels and component keys
 * (`Model::component_keys`), and docs are named after what they document.
 *
 * - `system`: views bound to `from` (`system = "from"`) are bound to `to`.
 * - `node`: `node` blocks keyed `from` are keyed `to` (a leading `/` stays).
 * - `port`: `port` blocks named `from` under the node keyed `component`.
 * - `connection`: `connection` blocks named `from` in views over `system`.
 * - `connection_path`: a connection's address as Flow steps write it
 *   (`scope/label`) moved from `from` to `to`.
 * - `doc`: `docs/<from>.md` becomes `docs/<to>.md`.
 *
 * `reparent_instance` reports `node` and `connection_path` effects for the
 * subtree it moves. */
export type RenameEffect =
  | { kind: "system"; from: string; to: string }
  | { kind: "node"; from: string; to: string }
  | { kind: "port"; component: string; from: string; to: string }
  | { kind: "connection"; system: string; from: string; to: string }
  | {
      kind: "filter_component";
      system: string;
      from: string;
      to: string;
      kept: boolean;
    }
  | { kind: "connection_path"; from: string; to: string }
  | { kind: "doc"; from: string; to: string };

export interface ApplyModelOpResult {
  applied: boolean;
  hcl?: string;
  path?: string;
  actions: ModelAction[];
  diagnostics: MutationDiagnostic[];
  /** What a rename changed outside the model file (`rename_*` only). */
  renames: RenameEffect[];
}

/** Applies one declarative model mutation via Rust; refusals come back as
 * `{ applied: false, diagnostics }`, never thrown. */
export function apply_model_op(
  filename: string,
  content: string,
  op: unknown,
): ApplyModelOpResult {
  return wasm_apply_model_op(filename, content, op) as ApplyModelOpResult;
}

export function serialize_views(views: ViewDefinition[]): string {
  return wasm_serialize_views(views);
}

export function parse_views(hcl: string): ViewDefinition[] {
  return wasm_parse_views(hcl) as ViewDefinition[];
}

/** Canonical text of one Flow file (`flows/<id>.hcl`): one unlabeled `flow`
 * block, steps in order, Markdown kept, defaults skipped. The Flow's `label`
 * (its id) is not written: the file name carries it. Comments are not kept. */
export function format_flow(flow: FlowDefinition): string {
  return wasm_format_flow(flow);
}

/** The Flow in `flows/<label>.hcl`. The file name is the Flow's id, so the
 * caller passes it as `label` (see `flowIdOfPath`). Throws when the HCL does
 * not parse or is not exactly one unlabeled `flow` block. */
export function parse_flow(hcl: string, label: string): FlowDefinition {
  return wasm_parse_flow(hcl, label) as FlowDefinition;
}

/** Applies a rename's view effects to one view file: bindings, `node` keys,
 * the `port` and `connection` blocks under them, and the filter's
 * `components` list. `undefined` when the
 * file names nothing that was renamed (nothing to write). Throws when the
 * view HCL does not parse. */
export function apply_renames_to_views(
  hcl: string,
  renames: readonly RenameEffect[],
): string | undefined {
  return wasm_apply_renames_to_views(hcl, renames);
}

/** Applies a rename's effects to one Flow file: highlighted instances follow
 * `node` effects, highlighted connections `connection_path` effects. The file
 * keeps its comments and layout. `undefined` when the file names nothing
 * that was renamed. Throws when the Flow HCL does not parse. */
export function apply_renames_to_flows(
  hcl: string,
  renames: readonly RenameEffect[],
): string | undefined {
  return wasm_apply_renames_to_flows(hcl, renames);
}

/** Points every step of one Flow file that opens view `from` at view `to`,
 * keeping the file's comments and layout. `undefined` when no step opens
 * `from`. Throws when the Flow HCL does not parse. */
export function rename_view_in_flows(
  hcl: string,
  from: string,
  to: string,
): string | undefined {
  return wasm_rename_view_in_flows(hcl, from, to);
}

/** Something a Flow step can name: a view by label, a component by key (or
 * a system by label: everything inside it counts), a connection by
 * `scope/label`. */
export type FlowTarget =
  | { kind: "view"; name: string }
  | { kind: "component"; name: string }
  | { kind: "connection"; name: string };

/** One Flow step that opens or highlights a target. */
export interface FlowStepUse {
  flow: string;
  /** The Flow's `full_name`, or its label. */
  flow_name: string;
  step: string;
  /** The step's `full_name`, or its label. */
  step_title: string;
  /** The names the step holds that point at the targets. */
  refs: string[];
}

/** The steps of the Flow file `flows/<label>.hcl` that open or highlight any
 * of `targets`, in reading order. Throws when the Flow HCL does not parse. */
export function flow_steps_using(
  hcl: string,
  label: string,
  targets: readonly FlowTarget[],
): FlowStepUse[] {
  return wasm_flow_steps_using(hcl, label, targets) as FlowStepUse[];
}

export interface ExampleFile {
  path: string;
  content: string;
}

export interface ExampleProject {
  id: string;
  name: string;
  description: string;
  files: ExampleFile[];
}

/** Seed layout of a brand-new empty project (shared with the MCP server). */
export interface EmptyProject {
  main_file: string;
  main_content: string;
  dirs: string[];
}

export function get_empty_project(): EmptyProject {
  return wasm_get_empty_project() as EmptyProject;
}

export function get_example_projects(): ExampleProject[] {
  return wasm_get_example_projects() as ExampleProject[];
}
