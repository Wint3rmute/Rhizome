// What Flow steps name outside their own file (a view by label, instances by
// key, connections by `scope/label`), for the edits that change those names.
//
// - `flowStepsUsing` is the one helper behind every delete dialog (a view,
//   an instance, a connection, a system): it lists the steps that still open
//   or highlight what the delete takes away (`componentDeleteTargets` for an
//   instance or a system). The delete leaves the reference in the Flow file;
//   the player shows it as missing.
// - `renameViewInFlows` points the steps that open a renamed view at its new
//   label, returning the file changes for the rename's history entry.
//
// The rules live in rhizome-core (`flow/refs.rs`); Flow files that do not
// parse are skipped, as they are already broken.
import type { FileChange } from "../../../../../history/projectHistory";
import {
  flow_steps_using,
  rename_view_in_flows,
  type FlowStepUse,
  type FlowTarget,
} from "../../../../../rhizome_wasm_wrapper";
import { flowIdOfPath, isFlowSource } from "../../../../../vfs/compile";
import type { ProjectFs } from "../../../../../vfs/fs";

const FLOWS_DIR = "flows";

/** A step that names a target, with the Flow file it is in. */
export interface FlowStepRef extends FlowStepUse {
  file: string;
}

/** Every Flow file of the project, path and text. */
async function flowFiles(
  fs: ProjectFs,
): Promise<{ path: string; text: string }[]> {
  // No flows directory: no Flow.
  const entries = await fs.readdir(FLOWS_DIR).catch(() => []);
  const files: { path: string; text: string }[] = [];
  for (const entry of entries) {
    const path = `${FLOWS_DIR}/${entry.path}`;
    if (!entry.isFile() || !isFlowSource(path)) continue;
    files.push({ path, text: await fs.readFile(path) });
  }
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

/** The Flow steps that open or highlight any of `targets`, Flow by Flow in
 * file order, steps in reading order. */
export async function flowStepsUsing(
  fs: ProjectFs,
  targets: readonly FlowTarget[],
): Promise<FlowStepRef[]> {
  if (targets.length === 0) return [];
  const steps: FlowStepRef[] = [];
  for (const { path, text } of await flowFiles(fs)) {
    try {
      steps.push(
        ...flow_steps_using(text, flowIdOfPath(path), targets).map((use) => ({
          ...use,
          file: path,
        })),
      );
    } catch {
      // A broken Flow already shows as broken.
    }
  }
  return steps;
}

/** A model connection as a delete sees it: its address and the indices of
 * the components its ends sit on. */
export interface ConnectionEnds {
  scopePath: string;
  label: string;
  from: number;
  to: number;
}

function within(key: string, ancestor: string): boolean {
  return key === ancestor || key.startsWith(`${ancestor}/`);
}

/** What deleting the component at `key` (or the system labeled `key`) takes
 * away from Flow steps: the component and everything inside it, plus every
 * connection with an end on any of those (`keys` are the model's component
 * keys, index-aligned with the connections' ends). */
export function componentDeleteTargets(
  key: string,
  keys: readonly string[],
  connections: readonly ConnectionEnds[],
): FlowTarget[] {
  const removed = (index: number): boolean => {
    const end = keys[index];
    return end !== undefined && within(end, key);
  };
  const targets: FlowTarget[] = [{ kind: "component", name: key }];
  for (const conn of connections) {
    if (removed(conn.from) || removed(conn.to)) {
      targets.push({
        kind: "connection",
        name: `${conn.scopePath}/${conn.label}`,
      });
    }
  }
  return targets;
}

/** Each step as the delete dialogs list it: "Flow name: step title". */
export function flowStepLines(steps: readonly FlowStepRef[]): string[] {
  return steps.map((step) => `${step.flow_name}: ${step.step_title}`);
}

/** Rewrites `view = "<from>"` to `<to>` in every Flow step that opens view
 * `from`, and returns each rewritten file with its text before and after. */
export async function renameViewInFlows(
  fs: ProjectFs,
  from: string,
  to: string,
): Promise<FileChange[]> {
  const changes: FileChange[] = [];
  if (from === to) return changes;
  for (const { path, text } of await flowFiles(fs)) {
    let after: string | undefined;
    try {
      after = rename_view_in_flows(text, from, to);
    } catch {
      continue;
    }
    if (after === undefined) continue;
    await fs.writeFile(path, after);
    changes.push({ path, before: text, after });
  }
  return changes;
}

/** The confirm-dialog list for `steps`, or `undefined` when there are none. */
export function flowStepDetails(
  steps: readonly FlowStepRef[],
  what: string,
): { heading: string; items: string[] } | undefined {
  if (steps.length === 0) return undefined;
  return {
    heading: `Flow steps that use ${what} (they will show it as missing):`,
    items: flowStepLines(steps),
  };
}
