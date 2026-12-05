// Rewrites the view files a `rename_system` model op affects.
//
// A system rename changes two things in a view file: the views bound to the
// system (`system = "…"`) and the key of every node under it
// (`system/instance/…`). Both are rewritten in one pass per file, so the
// returned previous content is the file as it was before the rename (one
// undo step), not after the first of the two rewrites.
import type { ProjectFs } from "../../../../vfs/fs";
import {
  type ComponentRename,
  rename_components_in_views,
  rename_systems_in_views,
  type SystemRename,
} from "../../../../rhizome_wasm_wrapper";
import { rewriteOtherViewFiles } from "./viewFiles";

/**
 * Rewrites every view file except `skipPath` so its views follow
 * `systemRenames` and its nodes follow `componentRenames`. Returns the
 * previous content of each rewritten file, for undo.
 */
export async function renameSystemsInViewFiles(
  fs: ProjectFs,
  systemRenames: readonly SystemRename[],
  componentRenames: readonly ComponentRename[],
  skipPath: string | null,
): Promise<Map<string, string>> {
  if (systemRenames.length === 0 && componentRenames.length === 0) {
    return new Map();
  }
  return rewriteOtherViewFiles(fs, skipPath, "rename_system", (before) => {
    const rebound = rename_systems_in_views(before, systemRenames);
    const current = rebound ?? before;
    return rename_components_in_views(current, componentRenames) ?? rebound;
  });
}
