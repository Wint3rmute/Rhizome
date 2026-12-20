// One undo history per open project, shared by every page.
//
// Modeling, Inventory and Flows all edit the same project, so Ctrl+Z must
// step back the most recent edit whichever page made it, and moving between
// pages must not lose the stack. The registry below hands every page the one
// `TransactionManager` of its project; the project layout drops it when the
// project closes or a pinned revision/baseline opens.
//
// Entries outlive the page that made them, so they cannot close over page
// state. A `fileTransaction` records the text of every file it changed,
// before and after, and `undo`/`redo` write those files. A page that is open
// re-reads what it shows after it asks the history to step.

import type { ProjectFs } from "../vfs/fs";
import { TransactionManager, type Transaction } from "./TransactionManager";

/** How many undo steps (and, independently, redo steps) are kept. */
export const UNDO_HISTORY_LIMIT = 100;

const histories = new Map<string, TransactionManager>();

/** The history of project `projectId`, created on first use. */
export function projectHistory(projectId: string): TransactionManager {
  let history = histories.get(projectId);
  if (history === undefined) {
    history = new TransactionManager(UNDO_HISTORY_LIMIT);
    histories.set(projectId, history);
  }
  return history;
}

/** Forgets the history of `projectId` (project closed, or pinned). */
export function dropProjectHistory(projectId: string): void {
  histories.get(projectId)?.clear();
  histories.delete(projectId);
}

/** One file an edit changed. `null` means the file does not exist. */
export interface FileChange {
  path: string;
  before: string | null;
  after: string | null;
}

/** The text of `path`, or `null` when it does not exist. */
export async function readFileOrNull(
  fs: ProjectFs,
  path: string,
): Promise<string | null> {
  try {
    return await fs.readFile(path);
  } catch {
    return null;
  }
}

async function writeText(
  fs: ProjectFs,
  path: string,
  text: string | null,
): Promise<void> {
  if (text === null) {
    await fs.rm(path, { force: true });
    return;
  }
  const slash = path.lastIndexOf("/");
  if (slash > 0) await fs.mkdir(path.slice(0, slash), { recursive: true });
  await fs.writeFile(path, text);
}

/** Writes every change's `before` (undo) or `after` (redo). Files are
 * written before they are removed, so a moved file is never missing. */
export async function applyFileChanges(
  fs: ProjectFs,
  changes: readonly FileChange[],
  direction: "undo" | "redo",
): Promise<void> {
  const target = (change: FileChange): string | null =>
    direction === "undo" ? change.before : change.after;
  const present = changes.filter((change) => target(change) !== null);
  const gone = changes.filter((change) => target(change) === null);
  for (const change of present) {
    await writeText(fs, change.path, target(change));
  }
  for (const change of gone) await writeText(fs, change.path, null);
}

/**
 * A history entry made of file writes.
 *
 * The first `do` calls `run`, which performs the edit and returns what it
 * changed (or `null` to refuse, so nothing is pushed). Every later `do`
 * (redo) writes the recorded `after` text, and `undo` writes the `before`
 * text, so the entry needs nothing from the page that made it.
 *
 * Lock refusals from the writes propagate to the caller of undo/redo.
 */
export function fileTransaction(options: {
  label: string;
  fs: ProjectFs;
  run: () => Promise<FileChange[] | null>;
  info?: unknown;
}): Transaction {
  let changes: FileChange[] | undefined;
  return {
    label: options.label,
    info: options.info,
    async do(): Promise<boolean> {
      if (changes === undefined) {
        const recorded = await options.run();
        if (recorded === null) return false;
        changes = recorded;
        return true;
      }
      await applyFileChanges(options.fs, changes, "redo");
      return true;
    },
    async undo(): Promise<void> {
      if (changes === undefined) return;
      await applyFileChanges(options.fs, changes, "undo");
    },
  };
}
