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
//
// Whole files are written back, so an entry must not run once someone else
// changed one of its files. Its files are written together, in one save that
// is refused unless each still holds what this tab left in it; the history
// then forgets its entries.

import { toastState } from "../ToastState.svelte";
import type { ProjectFs } from "../vfs/fs";
import {
  localWritesSettled,
  onLocalWrite,
  type LocalWrite,
} from "../vfs/localWrites";
import { TransactionManager, type Transaction } from "./TransactionManager";

/** How many undo steps (and, independently, redo steps) are kept. */
export const UNDO_HISTORY_LIMIT = 100;

const histories = new Map<string, TransactionManager>();

/** The history of project `projectId`, created on first use. */
export function projectHistory(projectId: string): TransactionManager {
  let history = histories.get(projectId);
  if (history === undefined) {
    history = new TransactionManager(UNDO_HISTORY_LIMIT, {
      onStale: () => {
        toastState.show(
          "Can't undo or redo: this project was changed elsewhere since",
          "warning",
        );
      },
      settled: () => localWritesSettled(projectId),
    });
    histories.set(projectId, history);
  }
  return history;
}

/** Forgets the history of `projectId` (project closed, or pinned). */
export function dropProjectHistory(projectId: string): void {
  histories.get(projectId)?.clear();
  histories.delete(projectId);
}

onLocalWrite({
  wrote(projectId, writes) {
    const history = histories.get(projectId);
    for (const { path, before, after } of writes) {
      history?.noteWrite(path, before, after);
    }
  },
  refused(projectId) {
    histories.get(projectId)?.clear();
  },
});

/** One file an edit changed. `null` means the file does not exist. */
export type FileChange = LocalWrite;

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

/**
 * Writes every change's `before` (undo) or `after` (redo) in one save, or
 * none: rejects with `StaleFilesError` when a file holds neither, nor what
 * `written` says this tab last left in it.
 */
export async function applyFileChanges(
  fs: ProjectFs,
  changes: readonly FileChange[],
  direction: "undo" | "redo",
  written?: ReadonlyMap<string, string | null>,
): Promise<void> {
  await fs.replaceFiles(
    changes.map(({ path, before, after }) => {
      const own = written?.get(path);
      return {
        path,
        // A later edit of this tab's own (a layout change) is not in the way.
        expected: own === undefined ? [before, after] : [before, after, own],
        content: direction === "undo" ? before : after,
      };
    }),
  );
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
    async do(written): Promise<boolean> {
      if (changes === undefined) {
        const recorded = await options.run();
        if (recorded === null) return false;
        changes = recorded;
        return true;
      }
      await applyFileChanges(options.fs, changes, "redo", written);
      return true;
    },
    async undo(written): Promise<void> {
      if (changes === undefined) return;
      await applyFileChanges(options.fs, changes, "undo", written);
    },
  };
}
