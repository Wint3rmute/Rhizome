// The views that have a picture to show: the Overview gallery reads it.
import type { Dirent, ProjectFs } from "../../../../../vfs/fs";
import { readDiagramLayoutFile, VIEW_LAYOUT_DIR } from "./persistence";

/**
 * The `views/*.hcl` files with at least one placed node, in directory order.
 *
 * A `view` file carrying just a `filter` block (see the worked examples) has
 * no canvas content: filters are applied by other renderers, not the
 * read-only viewer, so it would open as a blank diagram. It stays available
 * in the Modeling editor. A project without a `views/` directory has none.
 */
export async function listRenderableViews(fs: ProjectFs): Promise<Dirent[]> {
  let entries: Dirent[];
  try {
    entries = await fs.readdir(VIEW_LAYOUT_DIR);
  } catch {
    return [];
  }
  const files = entries.filter(
    (entry) => entry.isFile() && entry.name.endsWith(".hcl"),
  );
  const layouts = await Promise.all(
    files.map((file) =>
      // A view that doesn't parse has no picture. The diagnostics report it.
      readDiagramLayoutFile(fs, `${VIEW_LAYOUT_DIR}/${file.path}`).catch(
        () => null,
      ),
    ),
  );
  return files.filter(
    (_, i) => Object.keys(layouts[i]?.checked ?? {}).length > 0,
  );
}
