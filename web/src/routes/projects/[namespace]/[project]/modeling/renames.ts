// Follows a `rename_*` model op outside the model file.
//
// Every rename reports what it changed outside `main.hcl` as `RenameEffect`s:
// view bindings, node keys, `port` and `connection` blocks, the filter's
// `components` list, and the doc files.
// The open view's in-memory state follows through `renameOpenView` (its own
// save effect writes it). Every other view file, every Flow file and the doc
// file follow through `followRenames`, which returns what `unfollowRenames`
// needs to put them back on undo. The re-keying rules live in rhizome-core
// (`apply_renames_to_views`, `apply_renames_to_flows`); `renameOpenView`
// applies the view rule to the open view's maps.
import {
  apply_renames_to_flows,
  apply_renames_to_views,
  type RenameEffect,
} from "../../../../../rhizome_wasm_wrapper";
import { isFlowSource } from "../../../../../vfs/compile";
import type { FileChange } from "../../../../../history/projectHistory";
import { type ProjectFs, VfsError } from "../../../../../vfs/fs";
import type { PortSpot } from "./geometry";
import {
  type StoredBox,
  type StoredConnection,
  VIEW_LAYOUT_DIR,
} from "./persistence";

type NodeRename = Extract<RenameEffect, { kind: "node" }>;
type PortRename = Extract<RenameEffect, { kind: "port" }>;
type ConnectionRename = Extract<RenameEffect, { kind: "connection" }>;
type FilterComponentRename = Extract<
  RenameEffect,
  { kind: "filter_component" }
>;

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
  /** The view filter's `components` list (component labels). */
  filterComponents: string[];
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

/** `components` (the filter list of a view over `system`, named after the
 * rename) following each component relabeled in that system: the new label
 * replaces the old one, or joins it when other components still carry the
 * old label. A list already naming the new label only loses the old one. */
export function renameFilterComponents(
  components: readonly string[],
  renames: readonly RenameEffect[],
  system: string,
): string[] {
  let result = [...components];
  const relabeled: FilterComponentRename[] = ofKind(
    renames,
    "filter_component",
  );
  for (const { system: holder, from, to, kept } of relabeled) {
    if (holder !== system || !result.includes(from)) continue;
    const listed = result.includes(to);
    if (kept) {
      if (!listed) result.push(to);
    } else if (listed) {
      result = result.filter((label) => label !== from);
    } else {
      result = result.map((label) => (label === from ? to : label));
    }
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
  const boundTo = renamedSystem(system, renames);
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
      boundTo,
    ),
    filterComponents: renameFilterComponents(
      view.filterComponents,
      renames,
      boundTo,
    ),
  };
}

// ── Every other view file, and the doc ─────────────────────────────────────

/** What `followRenames` changed on disk, for `unfollowRenames`. */
export interface FollowedRenames {
  /** The previous content of each view file it rewrote, keyed by path. */
  views: Map<string, string>;
  /** The previous content of each Flow file it rewrote, keyed by path. */
  flows: Map<string, string>;
  /** The doc files it moved, by path. */
  docs: { from: string; to: string }[];
}

const DOCS_DIR = "docs";
const FLOWS_DIR = "flows";

/**
 * Rewrites every view file except `skipPath` (the open view, which the
 * caller re-keys in memory with `renameOpenView`) and every Flow file, and
 * moves the doc files a rename asks for: `<old>.md` anywhere under `docs/`
 * becomes `<new>.md` next to it. A view or Flow that does not parse is left
 * as it is: it is already broken, and the model write this follows has
 * landed. Flow files keep their comments and layout. A missing doc has nothing to
 * follow (W018 warns as usual), and an existing doc under the new name is
 * never overwritten.
 *
 * Lock refusals propagate: the caller handles a lost lock.
 */
export async function followRenames(
  fs: ProjectFs,
  renames: readonly RenameEffect[],
  skipPath: string | null,
): Promise<FollowedRenames> {
  const followed: FollowedRenames = {
    views: new Map(),
    flows: new Map(),
    docs: [],
  };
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
  // No flows directory: no Flow to follow.
  const flows = await fs.readdir(FLOWS_DIR).catch(() => []);
  for (const entry of flows) {
    const path = `${FLOWS_DIR}/${entry.path}`;
    if (!entry.isFile() || !isFlowSource(path)) continue;
    const before = await fs.readFile(path);
    let after: string | undefined;
    try {
      after = apply_renames_to_flows(before, renames);
    } catch (error) {
      console.warn(`rename: left ${path} as it is`, error);
      continue;
    }
    if (after === undefined) continue;
    await fs.writeFile(path, after);
    followed.flows.set(path, before);
  }
  const docRenames = ofKind(renames, "doc");
  if (docRenames.length === 0) return followed;
  // No docs directory: no doc to move.
  const docs = await fs.readdir(DOCS_DIR, { recursive: true }).catch(() => []);
  for (const { from, to } of docRenames) {
    for (const entry of docs) {
      if (!entry.isFile() || entry.name !== `${from}.md`) continue;
      const source = `${DOCS_DIR}/${entry.path}`;
      const target = `${source.slice(0, -entry.name.length)}${to}.md`;
      if (await moveDoc(fs, source, target)) {
        followed.docs.push({ from: source, to: target });
      }
    }
  }
  return followed;
}

/** Puts back what `followRenames` changed: the view and Flow files'
 * previous content, and each moved doc file. */
export async function unfollowRenames(
  fs: ProjectFs,
  followed: FollowedRenames,
): Promise<void> {
  for (const [path, content] of [...followed.views, ...followed.flows]) {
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
    await fs.rename(from, to);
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

/** What a rename's history entry says it did, for the page that undoes or
 * redoes it (Inventory reopens the entity under the matching label). */
export interface RenameInfo {
  kind: "rename";
  from: string;
  to: string;
  /** What was renamed: a component/system label, or a protocol. */
  entity: "label" | "protocol";
}

export function isRenameInfo(info: unknown): info is RenameInfo {
  return (
    typeof info === "object" &&
    info !== null &&
    (info as { kind?: unknown }).kind === "rename"
  );
}

/**
 * The file changes `followed` made, for a history entry (call it right after
 * `followRenames`): each rewritten view and Flow with its previous and
 * current text, and each moved doc as a removal at the old path plus a
 * creation at the new.
 */
export async function followedChanges(
  fs: ProjectFs,
  followed: FollowedRenames,
): Promise<FileChange[]> {
  const changes: FileChange[] = [];
  for (const [path, before] of [...followed.views, ...followed.flows]) {
    changes.push({ path, before, after: await fs.readFile(path) });
  }
  for (const { from, to } of followed.docs) {
    const text = await fs.readFile(to);
    changes.push({ path: to, before: null, after: text });
    changes.push({ path: from, before: text, after: null });
  }
  return changes;
}
