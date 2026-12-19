import { WORKSPACE_PAGES } from "./workspacePages";
import { projectSubpage } from "../vfs/projectId";

// The browser tab mirrors the workspace: "Rhizome: <project> - <page>". The
// page is whatever follows /projects/<namespace>/<slug>/ in the URL, resolved
// against the same WORKSPACE_PAGES list the navbar renders, so a new page is
// titled by being added to the navbar rather than by being remembered twice.
// Unknown segments (embeds, bad URLs) and off-project paths yield null and fall
// back to the project-only / bare forms in `formatPageTitle`.
export function pageLabelForPath(pathname: string): string | null {
  const segment = projectSubpage(pathname);
  if (segment === null) return null;
  if (segment === "history") return "History";
  if (segment === "threads") return "Threads";
  // Not in the navbar until Flows replace Explore (proposal 0008).
  if (segment === "flows") return "Flows";
  return WORKSPACE_PAGES.find((page) => page.id === segment)?.label ?? null;
}

export function formatPageTitle(
  projectName: string | null,
  pageLabel: string | null,
): string {
  if (projectName && pageLabel) return `Rhizome: ${projectName} - ${pageLabel}`;
  if (projectName) return `Rhizome: ${projectName}`;
  return "Rhizome";
}
