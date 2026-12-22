// Which text this tab's own edits replaced, and with what.
//
// The undo history has to tell its files' own later edits (a dragged box
// after a create) from everyone else's: only the former may be written over
// by an undo. Every edit passes through the path-based facade (./fs.ts),
// which reports it here. Module-level like ./saveHints: threading a context
// through every short-lived `openProjectFs` would buy nothing.
import { resolveNode, splitPath } from "./tree";
import { type FsNode, isFile } from "./types";
import { isLockRefusal } from "./vfsStore";

/** One file a local edit changed. `null` means the file does not exist. */
export interface LocalWrite {
  path: string;
  before: string | null;
  after: string | null;
}

/** A local edit as the listeners hear of it. `before` is `undefined` when an
 * earlier edit of the same file is still being saved: the text read then may
 * be from before that one. */
export interface NotedWrite {
  path: string;
  before: string | null | undefined;
  after: string | null;
}

export interface LocalWriteListener {
  /** Edits this tab is about to make, all in one save. */
  wrote(projectId: string, writes: readonly NotedWrite[]): void;
  /** The server refused an edit of this tab: the project is not what this
   * tab made of it. */
  refused(projectId: string): void;
}

const listeners = new Set<LocalWriteListener>();

/** The edits being saved: the paths each writes, by its save. */
const saving = new Map<string, Map<Promise<unknown>, readonly LocalWrite[]>>();

/** Resolves once the edits of `projectId` being saved now are settled. */
export async function localWritesSettled(projectId: string): Promise<void> {
  await Promise.allSettled([...(saving.get(projectId)?.keys() ?? [])]);
}

/** Tells `listener` about every edit this tab makes to project files. */
export function onLocalWrite(listener: LocalWriteListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Runs `save`, which makes `writes`, and tells the listeners about it. */
export async function localWrite<T>(
  projectId: string,
  writes: readonly LocalWrite[],
  save: () => Promise<T>,
): Promise<T> {
  const pending =
    saving.get(projectId) ?? new Map<Promise<unknown>, readonly LocalWrite[]>();
  saving.set(projectId, pending);
  const busy = new Set([...pending.values()].flat().map((write) => write.path));
  const noted = writes.map((write) =>
    busy.has(write.path) ? { ...write, before: undefined } : write,
  );
  // Before the save: the store shows the new text while it is on its way.
  for (const listener of listeners) listener.wrote(projectId, noted);
  const saved = save();
  pending.set(saved, writes);
  try {
    return await saved;
  } catch (error) {
    if (isLockRefusal(error)) {
      for (const listener of listeners) listener.refused(projectId);
    }
    throw error;
  } finally {
    pending.delete(saved);
    if (pending.size === 0) saving.delete(projectId);
  }
}

/** The files at or under `path` ("" for the whole project), with their text. */
export function filesUnder(nodes: FsNode[], path: string): [string, string][] {
  const root = splitPath(path).join("/");
  const children = new Map<string | null, FsNode[]>();
  for (const node of nodes) {
    const siblings = children.get(node.parentId);
    if (siblings === undefined) children.set(node.parentId, [node]);
    else siblings.push(node);
  }
  const files: [string, string][] = [];
  const visit = (node: FsNode, at: string): void => {
    if (isFile(node)) {
      files.push([at, node.content]);
      return;
    }
    for (const child of children.get(node.id) ?? []) {
      visit(child, `${at}/${child.name}`);
    }
  };
  if (root === "") {
    for (const node of children.get(null) ?? []) visit(node, node.name);
  } else {
    const node = resolveNode(nodes, root);
    if (node !== undefined) visit(node, root);
  }
  return files;
}
