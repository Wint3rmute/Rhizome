// Schema + loading for the Markdown "knowledge database" persisted into the
// active project's VFS under `docs/` (mirroring how diagram layouts live under
// `views/`). Each `.md` file's path (minus the `.md` suffix) is the key
// that associates it with a component's label, e.g. `docs/product.md` ↔
// component label `product`.
import { type ProjectFs } from "../../../../../vfs/fs";

// Conventional location for Markdown docs inside a project's VFS.
export const DOCS_DIR = "docs";

// A single doc: its key (path minus `.md`) and its raw Markdown content.
export interface ProjectDoc {
  key: string;
  content: string;
}

// Reads every ".md" file under `docs/` (recursively) into a list of docs,
// keyed by path minus the ".md" suffix. Missing docs directory yields an empty
// list rather than erroring.
export async function readProjectDocs(fs: ProjectFs): Promise<ProjectDoc[]> {
  const files = await fs.readFiles(DOCS_DIR);
  return files
    .filter(({ path }) => path.endsWith(".md"))
    .map(({ path, content }) => ({
      key: path.slice(DOCS_DIR.length + 1, -".md".length),
      content,
    }));
}
