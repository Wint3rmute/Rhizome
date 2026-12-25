// What the palette offers, given which page you are standing on.
//
// One palette, but not one fixed list: the *file* section narrows to the
// thing the page is actually about. On Modeling, which is
// "which diagram?", a row for `main.hcl` would open text where the user
// asked for a canvas. On Inventory, which is about the model's definitions,
// the files drop out entirely — the page switches and the definitions are
// the two answers it can give, and a file row is a third thing to search
// that lands the user on some other page entirely. Connections works the same
// way, with the project's connections as its answer.
//
// The page switches are always offered regardless — they are how you leave a
// page, so a palette that only showed what the current page was about would
// have no way out of it.
//
// Read off the segment after the project's address
// (`/projects/<namespace>/<slug>/<subpage>/…`). A project's slug is the slug
// of its name, so `/projects/local/explore` is a *project* named explore and
// has no subpage at all — which is why the segment is positional rather than
// a search for a name anywhere in the path.

import { projectSubpage } from "../vfs/projectId";

/**
 * What the Files section lists: every file, only the diagrams, or none of
 * them.
 *
 * `none` is not a narrower `views` — it is the section being absent, which
 * is why it is a scope rather than a boolean next to one. A page that lists
 * no files still offers the palette, so the section has to be able to say
 * so.
 */
export type FileScope = "none" | "views" | "flows" | "all";

export interface PaletteScope {
  files: FileScope;
  /** Whether the model's definitions get their own section (Inventory only). */
  inventory: boolean;
  /** Whether the connections get their own section (Connections only). */
  connections: boolean;
}

const EVERY_FILE: PaletteScope = {
  files: "all",
  inventory: false,
  connections: false,
};

const VIEWS_PAGES = new Set(["modeling"]);

export function paletteScopeForPath(pathname: string): PaletteScope {
  const subpage = projectSubpage(pathname) ?? "";
  if (VIEWS_PAGES.has(subpage)) return { ...EVERY_FILE, files: "views" };
  // Flows is "which Flow?": its Flow files, each opening in the player.
  if (subpage === "flows") return { ...EVERY_FILE, files: "flows" };
  if (subpage === "inventory") {
    return { ...EVERY_FILE, files: "none", inventory: true };
  }
  if (subpage === "connections") {
    return { ...EVERY_FILE, files: "none", connections: true };
  }
  return EVERY_FILE;
}
