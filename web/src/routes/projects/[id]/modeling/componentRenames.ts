// Re-keys per-view component state after a `rename_instance` or
// `rename_component` model op.
//
// Views key a node by its component key (`system/instance/child`), so renaming
// an instance changes the key of that instance and of everything below it.
// The model op reports every key that changed (`ComponentRename`); the open
// view's in-memory state is re-keyed with the pure helper here, and every
// other view file is rewritten through rhizome-core's
// `rename_components_in_views`.
import type { ProjectFs } from "../../../../vfs/fs";
import {
  type ComponentRename,
  rename_components_in_views,
} from "../../../../rhizome_wasm_wrapper";
import { rewriteOtherViewFiles } from "./viewFiles";

/** The new key of `key`, or `key` itself when the rename did not change it. */
export function renamedKey(
  key: string,
  renames: readonly ComponentRename[],
): string {
  return renames.find((rename) => rename.from === key)?.to ?? key;
}

/** `byKey` (any per-component view state) with each renamed key moved to its
 * new key. Entries already under a new key are kept as they are. */
export function renameComponentKeys<T>(
  byKey: Readonly<Record<string, T>>,
  renames: readonly ComponentRename[],
): Record<string, T> {
  const result: Record<string, T> = {};
  for (const [key, value] of Object.entries(byKey)) {
    const next = renamedKey(key, renames);
    if (next !== key && next in byKey) {
      result[key] = value; // Never overwrite an existing entry.
      continue;
    }
    result[next] = value;
  }
  return result;
}

/**
 * Rewrites every view file except `skipPath` (the open view) so its `node`
 * blocks follow `renames`. Returns the previous content of each rewritten
 * file, for undo.
 */
export async function renameComponentsInViewFiles(
  fs: ProjectFs,
  renames: readonly ComponentRename[],
  skipPath: string | null,
): Promise<Map<string, string>> {
  if (renames.length === 0) return new Map();
  return rewriteOtherViewFiles(
    fs,
    skipPath,
    "rename_instance/rename_component",
    (before) => rename_components_in_views(before, renames),
  );
}
