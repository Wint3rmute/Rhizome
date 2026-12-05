// Follows a `rename_*` model op outside the model file.
//
// Every rename reports what it changed outside `main.hcl` as `RenameEffect`s:
// view bindings, node keys, `port` and `connection` blocks, and the doc file.
// The open view's in-memory state follows through `renameOpenView` (its own
// save effect writes it). Every other view file and the doc file follow
// through `followRenames`, which returns what `unfollowRenames` needs to put
// them back on undo. The re-keying rule lives in rhizome-core
// (`apply_renames_to_views`); `renameOpenView` applies the same rule to the
// open view's maps.
import {
  apply_renames_to_views,
  type RenameEffect,
} from "../../../../rhizome_wasm_wrapper";
import { type ProjectFs, VfsError } from "../../../../vfs/fs";
import type { PortSpot } from "./geometry";
import {
  type StoredBox,
  type StoredConnection,
  VIEW_LAYOUT_DIR,
} from "./persistence";

type NodeRename = Extract<RenameEffect, { kind: "node" }>;
type PortRename = Extract<RenameEffect, { kind: "port" }>;
type ConnectionRename = Extract<RenameEffect, { kind: "connection" }>;

function ofKind<K extends RenameEffect["kind"]>(
  renames: readonly RenameEffect[],
  kind: K,
): Extract<RenameEffect, { kind: K }>[] {
  return renames.filter(
    (r): r is Extract<RenameEffect, { kind: K }> => r.kind === kind,
  );
}

// ── The open view ──────────────────────────────────────────────────────────

/** The open view's state that names model entities by key or label. */
export interface OpenView {
  checked: Record<string, StoredBox>;
  savedLayout: Record<string, StoredBox>;
  portPositions: Record<string, Record<string, PortSpot>>;
  visiblePorts: Record<string, string[]>;
  savedConnections: Record<string, StoredConnection>;
}

/** The new key of component `key`, or `key` itself when no rename moved it. */
export function renamedKey(
  key: string,
  renames: readonly RenameEffect[],
): string {
  return (
    ofKind(renames, "node").find((rename) => rename.from === key)?.to ?? key
  );
}

/** The new label of system `label`, or `label` itself. */
export function renamedSystem(
  label: string,
  renames: readonly RenameEffect[],
): string {
  return (
    ofKind(renames, "system").find((rename) => rename.from === label)?.to ??
    label
  );
}

/** `byKey` (any per-component view state) with each renamed key moved to its
 * new key. Entries already under a new key are kept as they are. */
export function renameComponentKeys<T>(
  byKey: Readonly<Record<string, T>>,
  renames: readonly RenameEffect[],
): Record<string, T> {
  const nodes: NodeRename[] = ofKind(renames, "node");
  const result: Record<string, T> = {};
  for (const [key, value] of Object.entries(byKey)) {
    const next = nodes.find((rename) => rename.from === key)?.to ?? key;
    // Never overwrite an existing entry.
    result[next !== key && next in byKey ? key : next] = value;
  }
  return result;
}

/** `byComponent` (keyed after the rename) with each renamed port's entry
 * moved to its new label. A component already holding the new label keeps
 * its own entry. */
export function renamePortEntries<T>(
  byComponent: Readonly<Record<string, Readonly<Record<string, T>>>>,
  renames: readonly RenameEffect[],
): Record<string, Record<string, T>> {
  const result: Record<string, Record<string, T>> = Object.fromEntries(
    Object.entries(byComponent).map(([key, byPort]) => [key, { ...byPort }]),
  );
  for (const { component, from, to } of ofKind(renames, "port")) {
    const byPort = result[component];
    if (byPort === undefined || !(from in byPort) || to in byPort) continue;
    const { [from]: moved, ...rest } = byPort;
    result[component] = { ...rest, [to]: moved as T };
  }
  return result;
}

/** `visiblePorts` (keyed after the rename) with each renamed port's label
 * replaced. */
export function renameVisiblePorts(
  visiblePorts: Readonly<Record<string, readonly string[]>>,
  renames: readonly RenameEffect[],
): Record<string, string[]> {
  const result: Record<string, string[]> = Object.fromEntries(
    Object.entries(visiblePorts).map(([key, labels]) => [key, [...labels]]),
  );
  for (const { component, from, to } of ofKind(renames, "port")) {
    const labels = result[component];
    if (labels === undefined || labels.includes(to)) continue;
    result[component] = labels.map((label) => (label === from ? to : label));
  }
  return result;
}

/** `byLabel` (the connection state of a view over `system`, named after the
 * rename) with each connection renamed in that system moved to its new label.
 * A label already holding an entry keeps it. */
export function renameSavedConnections<T>(
  byLabel: Readonly<Record<string, T>>,
  renames: readonly RenameEffect[],
  system: string,
): Record<string, T> {
  let result: Record<string, T> = { ...byLabel };
  const connections: ConnectionRename[] = ofKind(renames, "connection");
  for (const { system: holder, from, to } of connections) {
    if (holder !== system || !(from in result) || to in result) continue;
    const { [from]: moved, ...rest } = result;
    result = { ...rest, [to]: moved as T };
  }
  return result;
}

/**
 * The open view's state after `renames`: node keys first, then the ports and
 * connections under them (whose effects name the keys and systems after the
 * rename). `system` is the system the view is bound to, before the rename.
 * Returns new objects; the input is the undo snapshot's source.
 */
export function renameOpenView(
  view: Readonly<OpenView>,
  renames: readonly RenameEffect[],
  system: string,
): OpenView {
  const ports: PortRename[] = ofKind(renames, "port");
  const rekeyed = {
    portPositions: renameComponentKeys(view.portPositions, renames),
    visiblePorts: renameComponentKeys(view.visiblePorts, renames),
  };
  return {
    checked: renameComponentKeys(view.checked, renames),
    savedLayout: renameComponentKeys(view.savedLayout, renames),
    portPositions: renamePortEntries(rekeyed.portPositions, ports),
    visiblePorts: renameVisiblePorts(rekeyed.visiblePorts, ports),
    savedConnections: renameSavedConnections(
      view.savedConnections,
      renames,
      renamedSystem(system, renames),
    ),
  };
}

// ── Every other view file, and the doc ─────────────────────────────────────

/** What `followRenames` changed on disk, for `unfollowRenames`. */
export interface FollowedRenames {
  /** The previous content of each view file it rewrote, keyed by path. */
  views: Map<string, string>;
  /** The doc files it moved. */
  docs: { from: string; to: string }[];
}

const docPath = (label: string): string => `docs/${label}.md`;

/**
 * Rewrites every view file except `skipPath` (the open view, which the
 * caller re-keys in memory with `renameOpenView`) and moves the doc file a
 * rename asks for. A view that does not parse is left as it is: it is
 * already broken, and the model write this follows has landed. A missing doc
 * has nothing to follow (W018 warns as usual), and an existing doc under the
 * new name is never overwritten.
 *
 * Lock refusals propagate: the caller handles a lost lock.
 */
export async function followRenames(
  fs: ProjectFs,
  renames: readonly RenameEffect[],
  skipPath: string | null,
): Promise<FollowedRenames> {
  const followed: FollowedRenames = { views: new Map(), docs: [] };
  if (renames.length === 0) return followed;
  // No views directory: no view to re-key.
  const entries = await fs
    .readdir(VIEW_LAYOUT_DIR, { recursive: true })
    .catch(() => []);
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".hcl")) continue;
    const path = `${VIEW_LAYOUT_DIR}/${entry.path}`;
    if (path === skipPath) continue;
    const before = await fs.readFile(path);
    let after: string | undefined;
    try {
      after = apply_renames_to_views(before, renames);
    } catch (error) {
      console.warn(`rename: left ${path} as it is`, error);
      continue;
    }
    if (after === undefined) continue;
    await fs.writeFile(path, after);
    followed.views.set(path, before);
  }
  for (const { from, to } of ofKind(renames, "doc")) {
    if (await moveDoc(fs, from, to)) followed.docs.push({ from, to });
  }
  return followed;
}

/** Puts back what `followRenames` changed: the view files' previous content,
 * and each moved doc file. */
export async function unfollowRenames(
  fs: ProjectFs,
  followed: FollowedRenames,
): Promise<void> {
  for (const [path, content] of followed.views) {
    await fs.writeFile(path, content);
  }
  for (const { from, to } of followed.docs) await moveDoc(fs, to, from);
}

async function moveDoc(
  fs: ProjectFs,
  from: string,
  to: string,
): Promise<boolean> {
  try {
    await fs.rename(docPath(from), docPath(to));
    return true;
  } catch (error) {
    if (
      error instanceof VfsError &&
      (error.code === "ENOENT" || error.code === "EEXIST")
    ) {
      return false;
    }
    throw error;
  }
}
