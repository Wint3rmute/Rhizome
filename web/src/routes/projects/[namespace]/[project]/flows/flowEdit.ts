// Edits the Flow editor makes (proposal 0008, "Creating a Flow"). Pure
// functions over a parsed `FlowDefinition`: each returns a new Flow and never
// touches the one it was given, so an edit can be replayed on the text read
// back from the file (see `flowSave.ts`).
//
// Labels: a new step gets a label made from its title, or `step-<n>`, made
// unique within the Flow. Editing the title later keeps the label, so step
// links stay valid. A new Flow's label is made from its name the same way,
// unique among the project's Flows; it names the file and never changes.
import type {
  FlowDefinition,
  FlowHighlight,
  FlowStep,
} from "../../../../../rhizome_wasm_wrapper";

export type HighlightKind = "instance" | "connection";

/** The list of a `highlight` block that holds each kind. */
const HIGHLIGHT_LIST = {
  instance: "instances",
  connection: "connections",
} as const;

/** Something a step can highlight, as the highlight search lists it. */
export interface HighlightCandidate {
  kind: HighlightKind;
  ref: string;
}

/** Lower-case words joined by `-`: "The MCU reads" → "the-mcu-reads". */
export function slugify(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** `base`, or `base-2`, `base-3`… when `base` is taken. */
export function uniqueLabel(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base}-${String(n)}`)) n++;
  return `${base}-${String(n)}`;
}

function stepsOf(flow: FlowDefinition): FlowStep[] {
  return flow.steps ?? [];
}

/** A label for a step titled `title` at 0-based `index` of `flow`. */
export function newStepLabel(
  flow: FlowDefinition,
  title: string,
  index: number,
): string {
  const base = slugify(title) || `step-${String(index + 1)}`;
  return uniqueLabel(
    base,
    stepsOf(flow).map((step) => step.label),
  );
}

/** A label for a new Flow named `name`, unique among `taken`. */
export function newFlowLabel(name: string, taken: Iterable<string>): string {
  return uniqueLabel(slugify(name) || "flow", taken);
}

/** A new Flow with one bare step on `view`. */
export function createFlow(
  name: string,
  view: string,
  taken: Iterable<string>,
): FlowDefinition {
  const flow: FlowDefinition = {
    label: newFlowLabel(name, taken),
    steps: [{ label: "step-1", view }],
  };
  const fullName = name.trim();
  if (fullName !== "") flow.full_name = fullName;
  return flow;
}

function withSteps(flow: FlowDefinition, steps: FlowStep[]): FlowDefinition {
  return { ...flow, steps };
}

function cloneStep(step: FlowStep): FlowStep {
  const copy: FlowStep = { ...step };
  if (step.highlight !== undefined) {
    copy.highlight = {
      instances: [...(step.highlight.instances ?? [])],
      connections: [...(step.highlight.connections ?? [])],
    };
  }
  return copy;
}

/** An edit's result and the step to show next. */
export interface StepEdit {
  flow: FlowDefinition;
  /** Index of the step the editor selects after the edit, if any. */
  index: number | undefined;
}

/**
 * Inserts a step after `index` (at the start when the Flow is empty) on the
 * same view, with empty text and highlights.
 */
export function addStepAfter(flow: FlowDefinition, index: number): StepEdit {
  const steps = stepsOf(flow);
  const at = steps.length === 0 ? 0 : Math.min(index + 1, steps.length);
  const view = steps[Math.min(index, steps.length - 1)]?.view;
  const step: FlowStep = { label: newStepLabel(flow, "", at) };
  if (view !== undefined && view !== "") step.view = view;
  const next = [...steps];
  next.splice(at, 0, step);
  return { flow: withSteps(flow, next), index: at };
}

/** Copies step `index` right after it, under a fresh label. */
export function duplicateStep(flow: FlowDefinition, index: number): StepEdit {
  const steps = stepsOf(flow);
  const source = steps[index];
  if (source === undefined) return { flow, index: undefined };
  const copy = cloneStep(source);
  copy.label = newStepLabel(flow, source.full_name ?? "", index + 1);
  const next = [...steps];
  next.splice(index + 1, 0, copy);
  return { flow: withSteps(flow, next), index: index + 1 };
}

/** Removes step `index`; the step that takes its place is selected. */
export function deleteStep(flow: FlowDefinition, index: number): StepEdit {
  const steps = stepsOf(flow);
  if (steps[index] === undefined) return { flow, index: undefined };
  const next = steps.filter((_, i) => i !== index);
  return {
    flow: withSteps(flow, next),
    index: next.length === 0 ? undefined : Math.min(index, next.length - 1),
  };
}

/** Moves step `from` to position `to` (both 0-based, clamped). */
export function moveStep(
  flow: FlowDefinition,
  from: number,
  to: number,
): StepEdit {
  const steps = stepsOf(flow);
  const step = steps[from];
  if (step === undefined) return { flow, index: undefined };
  const target = Math.max(0, Math.min(to, steps.length - 1));
  const next = [...steps];
  next.splice(from, 1);
  next.splice(target, 0, step);
  return { flow: withSteps(flow, next), index: target };
}

/** The step texts the editor's fields change. Empty text removes the key. */
export interface StepPatch {
  full_name?: string;
  view?: string;
  description?: string;
  /** 1 (the fit) clears it. */
  zoom?: number;
}

/** A Flow step's zoom range (matches the compiler's `FlowZoom`). */
export const STEP_ZOOM_MIN = 0.5;
export const STEP_ZOOM_MAX = 10;

/** `value` within the step zoom range, rounded to tenths. */
export function clampStepZoom(value: number): number {
  const clamped = Math.min(STEP_ZOOM_MAX, Math.max(STEP_ZOOM_MIN, value));
  return Math.round(clamped * 10) / 10;
}

/** Applies `patch` to step `index`. The label never changes. */
export function updateStep(
  flow: FlowDefinition,
  index: number,
  patch: StepPatch,
): FlowDefinition {
  const steps = stepsOf(flow);
  const step = steps[index];
  if (step === undefined) return flow;
  const { full_name, view, description, zoom, ...rest } = cloneStep(step);
  const pick = (value: string | undefined, old: string | undefined) =>
    value === undefined ? old : value === "" ? undefined : value;
  const texts = {
    full_name: pick(patch.full_name, full_name),
    view: pick(patch.view, view),
    description: pick(patch.description, description),
  };
  const next: FlowStep = { ...rest };
  if (texts.full_name !== undefined) next.full_name = texts.full_name;
  if (texts.view !== undefined) next.view = texts.view;
  if (texts.description !== undefined) next.description = texts.description;
  const nextZoom = patch.zoom === undefined ? zoom : clampStepZoom(patch.zoom);
  if (nextZoom !== undefined && nextZoom !== 1) next.zoom = nextZoom;
  return withSteps(
    flow,
    steps.map((candidate, i) => (i === index ? next : candidate)),
  );
}

/** Sets (or clears, with "") the Flow's display name. The label stays. */
export function renameFlow(
  flow: FlowDefinition,
  fullName: string,
): FlowDefinition {
  const next = { ...flow };
  const trimmed = fullName.trim();
  if (trimmed === "") delete next.full_name;
  else next.full_name = trimmed;
  return next;
}

function withHighlight(
  flow: FlowDefinition,
  index: number,
  edit: (highlight: Required<FlowHighlight>) => Required<FlowHighlight>,
): FlowDefinition {
  const steps = stepsOf(flow);
  const step = steps[index];
  if (step === undefined) return flow;
  const highlight = edit({
    instances: [...(step.highlight?.instances ?? [])],
    connections: [...(step.highlight?.connections ?? [])],
  });
  const next = { ...step };
  if (highlight.instances.length === 0 && highlight.connections.length === 0) {
    delete next.highlight;
  } else {
    next.highlight = highlight;
  }
  return withSteps(
    flow,
    steps.map((candidate, i) => (i === index ? next : candidate)),
  );
}

/** Adds `ref` to the step's highlights, or removes it when present. */
export function toggleHighlight(
  flow: FlowDefinition,
  index: number,
  kind: HighlightKind,
  ref: string,
): FlowDefinition {
  return withHighlight(flow, index, (highlight) => {
    const list = highlight[HIGHLIGHT_LIST[kind]];
    return {
      ...highlight,
      [HIGHLIGHT_LIST[kind]]: list.includes(ref)
        ? list.filter((entry) => entry !== ref)
        : [...list, ref],
    };
  });
}

/** Removes `ref` from the step's highlights (a broken reference). */
export function removeHighlight(
  flow: FlowDefinition,
  index: number,
  kind: HighlightKind,
  ref: string,
): FlowDefinition {
  return withHighlight(flow, index, (highlight) => ({
    ...highlight,
    [HIGHLIGHT_LIST[kind]]: highlight[HIGHLIGHT_LIST[kind]].filter(
      (entry) => entry !== ref,
    ),
  }));
}

/** Drops every highlight of the step, so it shows the whole view. */
export function clearHighlights(
  flow: FlowDefinition,
  index: number,
): FlowDefinition {
  return withHighlight(flow, index, () => ({ instances: [], connections: [] }));
}

/** Whether the step highlights `ref`. */
export function isHighlighted(
  step: FlowStep | undefined,
  kind: HighlightKind,
  ref: string,
): boolean {
  return step?.highlight?.[HIGHLIGHT_LIST[kind]]?.includes(ref) === true;
}
