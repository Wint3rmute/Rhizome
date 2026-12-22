// Pure tree/path helpers operating on a flat FsNode[] list (see
// ./types.ts). Deliberately has zero Svelte/DOM/storage dependency, so
// it's unit tested directly (see tree.test.ts) without a store.
//
// This is the *only* place that translates between "/"-joined paths and
// the underlying id/parentId graph — everything above this module (see
// ./fs.ts) talks paths only; nothing outside ./vfs should ever need to
// look at an FsNode's id or parentId directly. (Rendering a nested tree
// for a sidebar is a *path*-shaped job — see ./pathTree.ts, which works
// off readdir's flat Dirent[] and never sees an FsNode.)
//
// Every function here assumes its input forms a valid forest (no cycles)
// except where noted — cycle *prevention* is the job of wouldCreateCycle,
// called by the store's moveNode before a move is applied.
import { type FsNode, isDirectory } from "./types";

// The nodes in each directory, by its id (`null`: the project root), in the
// order `nodes` lists them.
export function childrenOf(nodes: FsNode[]): Map<string | null, FsNode[]> {
  const children = new Map<string | null, FsNode[]>();
  for (const node of nodes) {
    const siblings = children.get(node.parentId);
    if (siblings === undefined) children.set(node.parentId, [node]);
    else siblings.push(node);
  }
  return children;
}

// Returns every descendant of `nodeId` (not including the node itself),
// in breadth-first order. Used for recursive directory delete, and by
// wouldCreateCycle below.
//
// Scoped to `projectId`: only that project's nodes can be a descendant, so a
// node in another project that happens to share an id is not walked into.
export function descendantsOf(
  projectId: string,
  nodeId: string,
  nodes: FsNode[],
): FsNode[] {
  const children = childrenOf(nodes.filter((n) => n.projectId === projectId));
  const result = [...(children.get(nodeId) ?? [])];
  // Grows as it is walked.
  for (const node of result) result.push(...(children.get(node.id) ?? []));
  return result;
}

// Whether re-parenting `nodeId` under `newParentId` would create a cycle
// — i.e. `newParentId` is `nodeId` itself, or one of its descendants.
// Moving to the project root (`newParentId === null`) is never a cycle.
// Intended to guard a future ProjectStore.moveNode before it applies a
// move.
export function wouldCreateCycle(
  projectId: string,
  nodeId: string,
  newParentId: string | null,
  nodes: FsNode[],
): boolean {
  if (newParentId === null) return false;
  if (newParentId === nodeId) return true;

  const byId = new Map(
    nodes.filter((n) => n.projectId === projectId).map((n) => [n.id, n]),
  );
  const seen = new Set<string>();
  let current = byId.get(newParentId);
  while (current !== undefined) {
    if (current.id === nodeId) return true;
    if (seen.has(current.id)) return false; // defensive: unrelated pre-existing cycle
    seen.add(current.id);
    current =
      current.parentId === null ? undefined : byId.get(current.parentId);
  }
  return false;
}

// Splits a "/"-joined path into non-empty segments, ignoring leading/
// trailing slashes and "." segments — so "", ".", "/", "./" all resolve
// to the project root (an empty segment list). Parent-relative ".."
// segments aren't supported; every path is resolved from the project
// root down, matching how callers (see fs.ts) always deal in
// project-rooted paths, never a "current working directory".
export function splitPath(path: string): string[] {
  return path.split("/").filter((segment) => segment !== "" && segment !== ".");
}

// Resolves a path to the node at that path, or `undefined` if any
// segment along the way doesn't exist (or the path is the project root
// itself, which has no corresponding FsNode).
export function resolveNode(nodes: FsNode[], path: string): FsNode | undefined {
  let parentId: string | null = null;
  let found: FsNode | undefined;
  for (const segment of splitPath(path)) {
    found = nodes.find((n) => n.parentId === parentId && n.name === segment);
    if (found === undefined) return undefined;
    parentId = found.id;
  }
  return found;
}

// Resolves the *directory* a path refers to, returning its id (or `null`
// for the project root itself). Returns `undefined` if the path doesn't
// exist, or exists but isn't a directory. Used by operations that need a
// parentId to act within (mkdir, writeFile, readdir, rename's
// destination).
export function resolveDirectory(
  nodes: FsNode[],
  path: string,
): { id: string | null } | undefined {
  const segments = splitPath(path);
  if (segments.length === 0) return { id: null };

  const node = resolveNode(nodes, path);
  if (node === undefined || !isDirectory(node)) return undefined;
  return { id: node.id };
}

// Splits a path into its parent directory path and final segment (the
// "basename"), e.g. "components/imu.hcl" -> { dirname: "components",
// basename: "imu.hcl" }. A single-segment path's dirname is "" (the
// project root). Throws for an empty/root path, which has no basename.
export function splitBasename(path: string): {
  dirname: string;
  basename: string;
} {
  const segments = splitPath(path);
  const basename = segments[segments.length - 1];
  if (basename === undefined) {
    throw new Error(`splitBasename: "${path}" has no basename (it's the root)`);
  }
  return {
    dirname: segments.slice(0, -1).join("/"),
    basename,
  };
}

// The project-relative path of every node of a project (e.g.
// "views/main.hcl"), by node id: the inverse of resolveNode, for all nodes in
// one pass. A node whose parents are missing or form a cycle has no path and
// is left out, as is every node of another project.
export function nodePaths(
  projectId: string,
  nodes: FsNode[],
): Map<string, string> {
  const byId = new Map<string, FsNode>();
  for (const node of nodes)
    if (node.projectId === projectId) byId.set(node.id, node);
  const paths = new Map<string, string>();
  const settled = new Set<string>();
  for (const start of byId.values()) {
    // Up to the first node that is settled, then back down.
    const chain: FsNode[] = [];
    let node: FsNode | undefined = start;
    while (node !== undefined && !settled.has(node.id)) {
      settled.add(node.id);
      chain.push(node);
      node = node.parentId === null ? undefined : byId.get(node.parentId);
    }
    for (const { id, parentId, name } of chain.reverse()) {
      if (parentId === null) {
        paths.set(id, name);
        continue;
      }
      const parent = paths.get(parentId);
      if (parent !== undefined) paths.set(id, `${parent}/${name}`);
    }
  }
  return paths;
}

// Every file and directory entry of one project as server-write entries:
// project-relative paths with content for files, bare paths for
// directories. Used by the HTTP backend's per-project writes; sorted by
// path so payloads are deterministic.
export function projectFiles(
  projectId: string,
  nodes: FsNode[],
): { path: string; content?: string }[] {
  const paths = nodePaths(projectId, nodes);
  const entries: { path: string; content?: string }[] = [];
  for (const node of nodes) {
    const path = node.projectId === projectId && paths.get(node.id);
    if (path === false || path === undefined) continue;
    if (isDirectory(node)) entries.push({ path });
    else entries.push({ path, content: node.content });
  }
  return entries.sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  );
}
