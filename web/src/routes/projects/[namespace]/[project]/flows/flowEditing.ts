// Runs Flow edits on the project's shared history and keeps the open
// project in step: the Flows list and the Flow editor share it.
//
// Editing follows the view editor's rules: a write refused for a lock goes
// through the same lock-loss path as Modeling (refresh the lock, reload,
// tell the user who holds the project), and an undo or redo refused that way
// drops the history, since every entry would be refused the same way.
import { handleLockLost } from "../../../../../collab/projectLock.svelte";
import { projectHistory } from "../../../../../history/projectHistory";
import type { Transaction } from "../../../../../history/TransactionManager";
import type { ProjectFs } from "../../../../../vfs/fs";
import { isLockRefusal } from "../../../../../vfs/vfsStore";
import { flowFileTransaction, flowPath, type FlowFileEdit } from "./flowSave";
import { isTypingTarget } from "../../../../../shortcuts/registry";

/** What the editor needs of the open project. */
export interface FlowProject {
  /** The open project's files; `null` while none is open. */
  fs: ProjectFs | null;
  reload(): Promise<unknown>;
}

/** Which step the editor shows before and after an edit, so undo and redo
 * can bring the reader back to the step they changed. */
export interface FlowEditInfo {
  kind: "flow-edit";
  flow: string;
  stepBefore: string | undefined;
  stepAfter: string | undefined;
}

export function isFlowEditInfo(info: unknown): info is FlowEditInfo {
  return (
    typeof info === "object" &&
    info !== null &&
    (info as { kind?: unknown }).kind === "flow-edit"
  );
}

/**
 * Runs one edit of Flow `flow` as one undo step, then reloads the project.
 * Returns whether the file changed.
 */
export async function runFlowEdit(
  projectId: string,
  project: FlowProject,
  options: {
    label: string;
    flow: string;
    edit: FlowFileEdit;
    /** Recorded on the entry, with the `stepAfter` the edit returns. */
    info?: FlowEditInfo;
  },
): Promise<boolean> {
  const fs = project.fs;
  if (fs === null) return false;
  const applied = await projectHistory(projectId).execute(
    flowFileTransaction({
      label: options.label,
      fs,
      path: flowPath(options.flow),
      edit: options.edit,
      onLocked: () => handleLockLost(() => project.reload()),
      info: options.info,
    }),
  );
  if (applied) await project.reload();
  return applied;
}

/**
 * Steps the project's history back or forward, whichever page made the
 * entry, and reloads the project. Returns the entry it stepped.
 */
export async function stepFlowHistory(
  projectId: string,
  project: FlowProject,
  direction: "undo" | "redo",
): Promise<Transaction | undefined> {
  const history = projectHistory(projectId);
  const entry = direction === "undo" ? history.peekUndo() : history.peekRedo();
  if (entry === undefined) return undefined;
  try {
    const stepped =
      direction === "undo" ? await history.undo() : await history.redo();
    if (!stepped) return undefined;
  } catch (error) {
    if (!isLockRefusal(error)) throw error;
    history.clear();
    await handleLockLost(() => project.reload());
    return undefined;
  }
  await project.reload();
  return entry;
}

/**
 * The history step a key press asks for: Ctrl/Cmd+Z undoes, Ctrl/Cmd+Shift+Z
 * and Ctrl/Cmd+Y redo. A text field keeps its own undo.
 */
export function historyKey(event: KeyboardEvent): "undo" | "redo" | null {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return null;
  if (isTypingTarget(event.target)) return null;
  const key = event.key.toLowerCase();
  if (key === "z") return event.shiftKey ? "redo" : "undo";
  if (key === "y") return "redo";
  return null;
}

/** `search` with `step` set to `label` (or removed), as a query string. */
export function withStep(search: string, label: string | undefined): string {
  const params = new URLSearchParams(search);
  if (label === undefined) params.delete("step");
  else params.set("step", label);
  const text = params.toString();
  return text === "" ? "" : `?${text}`;
}
