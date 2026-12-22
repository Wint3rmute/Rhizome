// Merges a project snapshot holding edits the server may or may not have
// (a save whose answer never came) with what the server has now, file by
// file. Used by ./serverStore before it reads or writes such a project again.

/** One entry of a canonical file set (`projectFiles`): a directory has no `content`. */
export interface FileEntry {
  path: string;
  content?: string;
}

export interface MergedFiles {
  files: FileEntry[];
  /** The paths where the server's change replaced the local state. */
  remote: string[];
  /** Those of them that were also edited here: the local edit is dropped. */
  conflicts: string[];
}

/** Content by path: `null` for a directory. */
type Tree = Map<string, string | null>;

function treeOf(files: readonly FileEntry[]): Tree {
  return new Map(files.map((file) => [file.path, file.content ?? null]));
}

function filesOf(tree: Tree): FileEntry[] {
  return [...tree].map(([path, content]) =>
    content === null ? { path } : { path, content },
  );
}

/** Whether some entry sits below a path that is a file. */
function hasFileAsParent(tree: Tree): boolean {
  for (const path of tree.keys()) {
    let slash = path.lastIndexOf("/");
    while (slash > 0) {
      if (typeof tree.get(path.slice(0, slash)) === "string") return true;
      slash = path.lastIndexOf("/", slash - 1);
    }
  }
  return false;
}

/**
 * Merges `local` (edited here) and `remote` (what the server has), both
 * descending from `base`. `sent` holds the file sets of the saves without an
 * answer: a remote state one of them wrote is this tab's own, not someone
 * else's change. Where both sides changed a path differently, the server's
 * state wins, since nothing here may overwrite it.
 */
export function mergeFiles(
  base: readonly FileEntry[],
  local: readonly FileEntry[],
  remote: readonly FileEntry[],
  sent: readonly (readonly FileEntry[])[],
): MergedFiles {
  const before = treeOf(base);
  const here = treeOf(local);
  const there = treeOf(remote);
  const own = [before, ...sent.map(treeOf)];
  const merged: Tree = new Map();
  const taken: string[] = [];
  const conflicts: string[] = [];
  for (const path of new Set([...here.keys(), ...there.keys()])) {
    const mine = here.get(path);
    const theirs = there.get(path);
    const keep =
      mine === theirs || own.some((tree) => tree.get(path) === theirs);
    const value = keep ? mine : theirs;
    if (value !== undefined) merged.set(path, value);
    if (keep) continue;
    taken.push(path);
    if (mine !== before.get(path)) conflicts.push(path);
  }
  if (hasFileAsParent(merged)) {
    // One side made a file where the other kept a directory: no mix of the
    // two is a tree, so the server's stands as a whole.
    const paths = new Set([...before.keys(), ...here.keys(), ...there.keys()]);
    const changed = [...paths].filter(
      (path) => here.get(path) !== there.get(path),
    );
    return {
      files: [...remote],
      remote: changed,
      conflicts: changed.filter((path) => here.get(path) !== before.get(path)),
    };
  }
  return { files: filesOf(merged), remote: taken, conflicts };
}
