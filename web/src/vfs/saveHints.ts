// What the next save did, in the app's words, for the server's audit trail
// (proposal 0007, task 0007.5).
//
// Every model mutation, file move and undoable transaction notes what it did
// here, before the write it causes; the server store takes the notes with
// the next `PUT .../files` as `hints`. The server only records them next to
// the revision (the activity feed shows the labels), so a note that rides
// along with an unrelated save is harmless, and one that never reaches a
// server (browser-only mode) is simply dropped by the next `take`.
//
// Module-level like ../mutationObserver: the writes happen deep inside
// short-lived call sites, and threading a context through each of them
// would buy nothing over one process-wide note.
import type { ModelAction } from "../actionLog";
import type { RenameEffect } from "../rhizome_wasm_wrapper";

/** What a save carries to the server as `hints`. */
export interface SaveHints {
  /** The undo label of the transaction the save belongs to. */
  label?: string;
  /** The core's logged actions since the last save. */
  actions?: ModelAction[];
  /** The rename effects since the last save. */
  renames?: RenameEffect[];
  /** Files moved since the last save: old path to new. */
  moved?: Record<string, string>;
}

/**
 * Most actions and renames kept between saves: as many as the server keeps.
 * Browser-only mode never saves to a server, so without a cap the notes
 * would only grow.
 */
const MAX_NOTES = 200;

/** The labels of the transactions running now, innermost last. */
const labels: string[] = [];
let actions: ModelAction[] = [];
let renames: RenameEffect[] = [];
let moved: Record<string, string> = {};

/**
 * Runs `run` with `label` as the label of every save it causes: the undo
 * label of the transaction it is.
 */
export async function withSaveLabel<T>(
  label: string,
  run: () => Promise<T> | T,
): Promise<T> {
  labels.push(label);
  try {
    return await run();
  } finally {
    const index = labels.lastIndexOf(label);
    if (index !== -1) labels.splice(index, 1);
  }
}

/** Notes what a model mutation did, before its write. */
export function noteModelChange(
  changed: readonly ModelAction[],
  effects: readonly RenameEffect[] = [],
): void {
  actions = [...actions, ...changed].slice(-MAX_NOTES);
  renames = [...renames, ...effects].slice(-MAX_NOTES);
}

/** Notes a file or directory move, before the writes it causes. */
export function noteMovedFile(from: string, to: string): void {
  moved = { ...moved, [from]: to };
}

/**
 * The hints for the save going out now, or undefined without any. The
 * actions, renames and moves are handed over once; the label stays for the
 * transaction's other saves.
 */
export function takeSaveHints(): SaveHints | undefined {
  const hints: SaveHints = {};
  const label = labels.at(-1);
  if (label !== undefined) hints.label = label;
  if (actions.length > 0) hints.actions = actions;
  if (renames.length > 0) hints.renames = renames;
  if (Object.keys(moved).length > 0) hints.moved = moved;
  actions = [];
  renames = [];
  moved = {};
  return Object.keys(hints).length === 0 ? undefined : hints;
}
