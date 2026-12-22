// Saving the Flow editor's edits (proposal 0008, task 0008.6).
//
// Every edit swaps the whole `flows/<flow>.hcl` file: the editor's change is
// replayed on the Flow parsed from the file as it is now, and the file is
// rewritten with the canonical text from rhizome-core (`format_flow`), which
// keeps step order and Markdown and skips defaults. Comments in the file are
// lost on the first edit.
//
// Each edit is one entry on the project's shared history: a
// `fileTransaction` whose redo writes the new text and whose undo writes the
// old, so Ctrl+Z steps it back from any page.
import type { Transaction } from "../../../../../history/TransactionManager";
import {
  applyFileChanges,
  fileTransaction,
  readFileOrNull,
  type FileChange,
} from "../../../../../history/projectHistory";
import {
  format_flow,
  parse_flow,
  type FlowDefinition,
} from "../../../../../rhizome_wasm_wrapper";
import { flowIdOfPath } from "../../../../../vfs/compile";
import type { ProjectFs } from "../../../../../vfs/fs";
import { isLockRefusal } from "../../../../../vfs/vfsStore";

/** The file of the Flow with id `label` (its file name, never written to the
 * file itself). */
export function flowPath(label: string): string {
  return `flows/${label}.hcl`;
}

/** What an edit makes of a Flow file. */
export interface FlowEdited {
  /** The new Flow, or `null` to delete the file. */
  flow: FlowDefinition | null;
  /** The step to show once the edit is in, if it moves the reader. */
  stepAfter?: string | undefined;
}

/**
 * What an edit does with the Flow read from the file (`null` when the file
 * is missing or does not hold a Flow), or `undefined` to refuse (nothing is
 * written or pushed). It only returns its result, so it is safe to replay.
 */
export type FlowFileEdit = (
  current: FlowDefinition | null,
) => FlowEdited | undefined;

/** An edit of an existing Flow: refused when the file holds none (missing or
 * malformed), so a broken file is never overwritten by mistake. */
export function onFlow(
  edit: (flow: FlowDefinition) => FlowEdited,
): FlowFileEdit {
  return (flow) => (flow === null ? undefined : edit(flow));
}

/** Deletes the Flow's file, but only when it holds a Flow: a missing or
 * malformed file is left alone, like in `onFlow`. */
export const deleteFlowFile: FlowFileEdit = (flow) =>
  flow === null ? undefined : { flow: null };

/** The Flow in the file at `path`, or `null` when the file is missing or
 * does not hold exactly one unlabeled `flow` block. */
function parseFlowFile(
  path: string,
  text: string | null,
): FlowDefinition | null {
  if (text === null) return null;
  try {
    return parse_flow(text, flowIdOfPath(path));
  } catch {
    return null;
  }
}

/**
 * One edit of the Flow file at `path` as a history entry. A write refused
 * for a lock calls `onLocked` and pushes nothing; an edit that leaves the
 * text as it was pushes nothing either.
 */
export function flowFileTransaction(options: {
  label: string;
  fs: ProjectFs;
  path: string;
  edit: FlowFileEdit;
  onLocked: () => Promise<void>;
  /** Recorded on the entry, with the `stepAfter` the edit returns. */
  info?: { stepAfter: string | undefined } | undefined;
}): Transaction {
  const { fs, path } = options;
  return fileTransaction({
    label: options.label,
    fs,
    info: options.info,
    run: async (): Promise<FileChange[] | null> => {
      const before = await readFileOrNull(fs, path);
      const edited = options.edit(parseFlowFile(path, before));
      if (edited === undefined) return null;
      if (options.info) options.info.stepAfter = edited.stepAfter;
      const after = edited.flow === null ? null : format_flow(edited.flow);
      if (after === before) return null;
      const change: FileChange = { path, before, after };
      try {
        await applyFileChanges(fs, [change], "redo");
      } catch (error) {
        if (!isLockRefusal(error)) throw error;
        await options.onLocked();
        return null;
      }
      return [change];
    },
  });
}
